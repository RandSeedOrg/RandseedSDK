import { spawnSync } from "node:child_process";
import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize } from "node:path";

const MIB = 1024 * 1024;
const MAX_BROWSER_FILE_BYTES = 16 * MIB;
const MAX_BROWSER_BYTES = 128 * MIB;
const MAX_BROWSER_FILES = 3000;
const GAME_ID_METADATA_BYTES = Buffer.byteLength('\n    <meta name="randseed-game-id" content="local-game">');
const MAX_PACKAGE_BYTES = 512 * MIB;
const TAR_TIMEOUT_MS = 120_000;
const BROWSER_CODE = new Set([".html", ".htm", ".js", ".mjs", ".cjs"]);
// Match the v19 staging filter for projects without package.json.
const STATIC_EXTENSIONS = new Set([
  ".aac", ".avif", ".basis", ".bin", ".bmp", ".css", ".csv", ".data", ".dds", ".glb", ".gltf",
  ".htm", ".html", ".ico", ".jpeg", ".jpg", ".js", ".json", ".ktx", ".ktx2", ".m4a", ".mid",
  ".mp3", ".mp4", ".ogg", ".ogv", ".opus", ".otf", ".pck", ".png", ".svg", ".ttf", ".wav",
  ".webm", ".webmanifest", ".webp", ".woff", ".woff2", ".wasm",
]);

class ArtifactError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function record(checks, stage, status, code, message) {
  checks.push({ stage, status, code, message });
  return status === "PASS" || status === "N/A";
}

function regularFile(root, path) {
  const parts = path.split("/");
  if (isAbsolute(path) || parts.some(part => !part || part === ".." || part === ".")
    || /[\\:\x00-\x1f\x7f]/.test(path)) {
    throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Use a safe relative artifact path.");
  }
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isSymbolicLink()) {
      throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Artifact paths cannot traverse symbolic links.");
    }
    if (index === parts.length - 1) return stat.isFile() ? { path: current, size: stat.size } : null;
    if (!stat.isDirectory()) return null;
  }
  return null;
}

function checkBrowserSize(root, indexPath, fallback, ignoredDirectory) {
  let files = 0;
  let bytes = 0;
  const directories = [root];
  while (directories.length) {
    const directory = directories.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const extension = extname(entry.name).toLowerCase();
      if (fallback && (entry.name.startsWith(".") || entry.name === "node_modules" || path === ignoredDirectory)) continue;
      if (entry.isDirectory()) {
        directories.push(path);
        continue;
      }
      if (fallback && (!entry.isFile() || !STATIC_EXTENSIONS.has(extension))) continue;
      if (!entry.isFile()) throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Browser outputs must be regular files.");
      const size = lstatSync(path).size + (path === indexPath ? GAME_ID_METADATA_BYTES : 0);
      if (size > MAX_BROWSER_FILE_BYTES && BROWSER_CODE.has(extension)) {
        throw new ArtifactError("FRONTEND_FILE_TOO_LARGE", "Limit each browser HTML and JavaScript file to 16 MiB.");
      }
      files += 1;
      bytes += size;
      if (files > MAX_BROWSER_FILES || bytes > MAX_BROWSER_BYTES) {
        throw new ArtifactError("FRONTEND_OUTPUT_TOO_LARGE", "Limit the browser output to 3,000 files and 128 MiB.");
      }
    }
  }
}

function reportError(checks, stage, error) {
  if (error instanceof ArtifactError) return record(checks, stage, "FAIL", error.code, error.message);
  return record(checks, stage, "UNVERIFIED", "ARTIFACT_CHECK_UNAVAILABLE", "Could not complete the local artifact check and cleanup.");
}

export function checkFrontend(root, plan, checks) {
  try {
    const frontend = normalize(plan.frontend).replace(/\/$/, "");
    if (plan.frontend.includes("..") || frontend === "." || !frontend) {
      throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Place frontend output in a folder inside the game root.");
    }
    const output = regularFile(root, `${frontend}/index.html`);
    const fallback = !output && plan.manager === null;
    const index = output ?? (fallback ? regularFile(root, "index.html") : null);
    if (!index) {
      return record(checks, "frontend", "FAIL", "FRONTEND_INDEX_MISSING", "Build or stage a root index.html in the configured output directory.");
    }
    checkBrowserSize(fallback ? root : dirname(index.path), index.path, fallback, join(root, frontend));
    const html = readFileSync(index.path, "utf8");
    if (!/<head\b[^>]*>/i.test(html)) {
      return record(checks, "frontend", "FAIL", "INDEX_HTML_HEAD_REQUIRED", "Add a head element for RandSeed deployment metadata.");
    }
    if (/<meta\s+name=["']randseed-game-id["']/i.test(html)) {
      return record(checks, "frontend", "FAIL", "INDEX_HTML_RESERVED_META", "Remove the reserved randseed-game-id meta tag.");
    }
    const message = fallback ? "Root index.html is eligible for static staging." : "Frontend index.html and output sizes passed.";
    return record(checks, "frontend", "PASS", "FRONTEND_ARTIFACT_READY", message);
  } catch (error) {
    return reportError(checks, "frontend", error);
  }
}

function defaultEntrypoint(root, entrypoint) {
  const candidates = [
    entrypoint,
    `build/${entrypoint}`,
    `dist/${entrypoint}`,
    `target/release/${entrypoint}`,
    `target/release/${basename(entrypoint)}`,
  ];
  for (const candidate of candidates) {
    const file = regularFile(root, candidate);
    if (file) return file;
  }
  return null;
}

function runTar(root, args) {
  const env = { PATH: process.env.PATH };
  const result = spawnSync("tar", args, { cwd: root, env, encoding: "utf8", timeout: TAR_TIMEOUT_MS });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new ArtifactError("PACKAGE_ARCHIVE_INVALID", "Could not create or verify the default backend archive.");
  }
  return result.stdout;
}

function verifyArchive(root, backend, source) {
  const { runtime, entrypoint, port } = backend;
  const manifest = JSON.stringify({ runtime, entrypoint, port, healthCheckPath: "/health" });
  if (source.size === 0 || source.size + Buffer.byteLength(manifest) > MAX_PACKAGE_BYTES) {
    throw new ArtifactError("PACKAGE_ENTRYPOINT_SIZE_INVALID", "Produce a nonempty entrypoint within the 512 MiB backend package limit.");
  }
  const directory = mkdtempSync(join(root, ".randseed-package-"));
  try {
    const contents = join(directory, "contents");
    const staged = join(contents, entrypoint);
    const archive = join(directory, "code.tar.gz");
    mkdirSync(dirname(staged), { recursive: true });
    copyFileSync(source.path, staged);
    writeFileSync(join(contents, "manifest.json"), manifest, { flag: "wx" });
    runTar(root, ["-czf", archive, "-C", contents, "."]);
    if (lstatSync(archive).size > MAX_PACKAGE_BYTES) {
      throw new ArtifactError("PACKAGE_ARCHIVE_TOO_LARGE", "Reduce the compressed backend package to 512 MiB or less.");
    }
    runTar(root, ["-tf", archive, "--", `./${entrypoint}`]);
    if (runTar(root, ["-xOf", archive, "--", "./manifest.json"]) !== manifest) {
      throw new ArtifactError("PACKAGE_MANIFEST_MISMATCH", "The backend archive manifest must match the deployment configuration.");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function checkPackage(root, plan, checks) {
  if (!plan.backend) {
    return record(checks, "package", "N/A", "PACKAGE_STATIC_GAME", "Static games do not need a backend package.");
  }
  try {
    const { entrypoint } = plan.backend;
    if (entrypoint.split("/")[0] === "manifest.json") {
      throw new ArtifactError("PACKAGE_ENTRYPOINT_RESERVED", "Choose a backend entrypoint outside the reserved manifest.json path.");
    }
    const file = defaultEntrypoint(root, entrypoint);
    if (!file) {
      const message = "Produce the configured backend entrypoint. If build:room creates it, expose that script as build:backend-bundle.";
      return record(checks, "package", "FAIL", "PACKAGE_ENTRYPOINT_MISSING", message);
    }
    verifyArchive(root, plan.backend, file);
    return record(checks, "package", "PASS", "PACKAGE_ARCHIVE_READY", "The default backend archive contains its entrypoint and matching manifest.");
  } catch (error) {
    return reportError(checks, "package", error);
  }
}
