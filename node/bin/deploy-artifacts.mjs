import { spawnSync } from "node:child_process";
import {
  closeSync, constants, copyFileSync, fstatSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readFileSync, readSync,
  rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from "node:path";
import { CURRENT_WORKFLOW } from "./deploy-plan.mjs";
import { inspectRoomMembership, unreadableRoomMembership } from "./deploy-room-membership.mjs";

const MIB = 1024 * 1024;
const MAX_BROWSER_FILE_BYTES = 16 * MIB;
const DEFAULT_BROWSER_LIMITS = CURRENT_WORKFLOW.browserLimits;
const GAME_ID_METADATA_BYTES = Buffer.byteLength('\n    <meta name="randseed-game-id" content="local-game">');
const MAX_PACKAGE_BYTES = 512 * MIB;
const TAR_TIMEOUT_MS = 120_000;
const BROWSER_CODE = new Set([".html", ".htm", ".js", ".mjs", ".cjs"]);
// Gamecreator docs/templates/randseed-deploy.yml v19, steps 5 and 11.
const STATIC_EXTENSIONS = new Set([
  ".aac", ".avif", ".basis", ".bin", ".bmp", ".css", ".csv", ".data", ".dds", ".eot", ".fbx",
  ".gif", ".glb", ".gltf", ".htm", ".html", ".ico", ".jpeg", ".jpg", ".js", ".json", ".ktx",
  ".ktx2", ".m4a", ".mid", ".midi", ".mp3", ".mp4", ".mtl", ".obj", ".ogg", ".ogv", ".otf",
  ".pck", ".png", ".svg", ".ttf", ".txt", ".unityweb", ".wasm", ".wav", ".webm", ".webmanifest",
  ".webp", ".woff", ".woff2", ".xml",
]);
const BLOCKED_BROWSER_DIRECTORIES = new Set(["node_modules", ".git"]);
const BLOCKED_BROWSER_EXTENSIONS = new Set([
  ".bash", ".bat", ".cgi", ".cmd", ".dylib", ".dll", ".exe", ".msi", ".php", ".pl",
  ".ps1", ".py", ".rb", ".sh", ".so", ".toml", ".wrangler", ".yaml", ".yml", ".jsonc",
]);
const BLOCKED_SHELL_ESCAPES = ["window.top", "top.location", "parent.location", "window.parent"];

class ArtifactError extends Error {
  constructor(code, message, fix) {
    super(message);
    this.code = code;
    this.fix = fix;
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

function safeAssetName(path) {
  return path.length <= 512 && !/[^A-Za-z0-9_.@+/\-]/.test(path)
    ? path : undefined;
}

function rejectBrowserAsset(root, path, name, code, reason, action) {
  const file = safeAssetName(relative(root, path)) ?? "(browser output)";
  throw new ArtifactError(code, `${safeAssetName(name) ?? "A browser artifact path"} ${reason} ${action}`,
    { kind: "error", code, file, reason, action });
}

function selectBrowserEntry(root, base, path, entry, staged) {
  const name = relative(base, path);
  if (entry.isDirectory()) {
    if (BLOCKED_BROWSER_DIRECTORIES.has(entry.name)) {
      rejectBrowserAsset(root, path, name, "BROWSER_UNSUPPORTED_DIRECTORY",
        "contains dependency installations or source repository data.", "Exclude this directory from the browser output and rebuild.");
    }
    staged.directories.add(name);
    return;
  }
  if (!entry.isFile()) {
    throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Browser outputs must be regular files.");
  }
  staged.files.set(name, path);
}

function overlayStaticFile(root, path, entry, staged) {
  if (!entry.isFile() || !STATIC_EXTENSIONS.has(extname(entry.name).toLowerCase())) return;
  const name = relative(root, path);
  if (staged.directories.has(name)) {
    throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Resolve conflicting file and directory paths in the browser output.");
  }
  for (let parent = dirname(name); parent !== "."; parent = dirname(parent)) {
    if (staged.files.has(parent)) {
      throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Resolve conflicting file and directory paths in the browser output.");
    }
  }
  staged.files.set(name, path);
}

function browserOutputTooLarge({ files, mib }) {
  return new ArtifactError("FRONTEND_OUTPUT_TOO_LARGE",
    `Limit the browser output to ${files.toLocaleString("en-US")} files and ${mib} MiB.`);
}

function collectBrowserFiles(root, base, staged, limits, ignoredOutput) {
  const directories = [base];
  while (directories.length) {
    const directory = directories.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (ignoredOutput && (entry.name.startsWith(".") || entry.name === "node_modules" || path === ignoredOutput)) continue;
      if (ignoredOutput) overlayStaticFile(root, path, entry, staged);
      else selectBrowserEntry(root, base, path, entry, staged);
      if (entry.isDirectory()) directories.push(path);
      if (staged.files.size > limits.files) throw browserOutputTooLarge(limits);
    }
  }
}

function checkBrowserSizes(files, limits) {
  let bytes = 0;
  for (const [name, path] of files) {
    const size = lstatSync(path).size + (name === "index.html" ? GAME_ID_METADATA_BYTES : 0);
    if (size > MAX_BROWSER_FILE_BYTES && BROWSER_CODE.has(extname(name).toLowerCase())) {
      throw new ArtifactError("FRONTEND_FILE_TOO_LARGE", "Limit each browser HTML and JavaScript file to 16 MiB.");
    }
    bytes += size;
    if (bytes > limits.mib * MIB) throw browserOutputTooLarge(limits);
  }
}

function checkBrowserRules(root, files) {
  for (const [name, path] of files) {
    if (!BROWSER_CODE.has(extname(name).toLowerCase())) continue;
    const content = readFileSync(path, "utf8").toLowerCase();
    const pattern = BLOCKED_SHELL_ESCAPES.find(value => content.includes(value));
    if (pattern) {
      rejectBrowserAsset(root, path, name, "BROWSER_SHELL_ESCAPE",
        `contains blocked shell escape pattern "${pattern}".`,
        "Trace it to the source or dependency, remove the reference or replace the dependency, then rebuild.");
    }
  }
  for (const [name, path] of files) {
    if (BLOCKED_BROWSER_EXTENSIONS.has(extname(name).toLowerCase())) {
      rejectBrowserAsset(root, path, name, "BROWSER_UNSUPPORTED_FILE", "is an unsupported server-side or native file.",
        "Exclude it and rebuild the browser export.");
    }
  }
}

function projectedBrowserFiles(root, output, fallback, limits = DEFAULT_BROWSER_LIMITS) {
  const staged = { files: new Map(), directories: new Set() };
  if (!fallback || lstatSync(output, { throwIfNoEntry: false })) collectBrowserFiles(root, output, staged, limits);
  // The static build copies into the existing output directory and replaces matching files.
  if (fallback) collectBrowserFiles(root, root, staged, limits, output);
  return staged.files;
}

function frontendOutput(root, plan) {
  const frontend = normalize(plan.frontend).replace(/\/$/, "");
  if (plan.frontend.includes("..") || frontend === "." || !frontend) {
    throw new ArtifactError("ARTIFACT_PATH_UNSAFE", "Place frontend output in a folder inside the game root.");
  }
  const output = regularFile(root, `${frontend}/index.html`);
  const fallback = !output && plan.manager === null;
  const index = output ?? (fallback ? regularFile(root, "index.html") : null);
  return { frontend, fallback, index };
}

function reportError(checks, stage, error) {
  if (error instanceof ArtifactError) return record(checks, stage, "FAIL", error.code, error.message);
  return record(checks, stage, "UNVERIFIED", "ARTIFACT_CHECK_UNAVAILABLE", "Could not complete the local artifact check and cleanup.");
}

export function checkFrontend(root, plan, checks, fixes = [], limits = DEFAULT_BROWSER_LIMITS) {
  try {
    const { frontend, fallback, index } = frontendOutput(root, plan);
    if (!index) {
      return record(checks, "frontend", "FAIL", "FRONTEND_INDEX_MISSING", "Build or stage a root index.html in the configured output directory.");
    }
    const files = projectedBrowserFiles(root, join(root, frontend), fallback, limits);
    checkBrowserSizes(files, limits);
    checkBrowserRules(root, files);
    const html = readFileSync(index.path, "utf8");
    if (!/<head\b[^>]*>/i.test(html)) {
      return record(checks, "frontend", "FAIL", "INDEX_HTML_HEAD_REQUIRED", "Add a head element for RandSeed deployment metadata.");
    }
    if (/<meta\s+name=["']randseed-game-id["']/i.test(html)) {
      return record(checks, "frontend", "FAIL", "INDEX_HTML_RESERVED_META", "Remove the reserved randseed-game-id meta tag.");
    }
    const message = fallback
      ? "The projected static output passed browser runtime validation."
      : "Frontend index.html, output sizes, and browser runtime validation passed.";
    return record(checks, "frontend", "PASS", "FRONTEND_ARTIFACT_READY", message);
  } catch (error) {
    if (error instanceof ArtifactError && error.fix) fixes.push(error.fix);
    return reportError(checks, "frontend", error);
  }
}

function readProjectedArtifact(root, files, name, limit) {
  const path = files.get(name);
  if (!path) return null;
  const file = regularFile(root, relative(root, path));
  if (!file) throw new Error("The checked browser artifact changed.");
  const fd = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("Expected a regular browser artifact.");
    if (stat.size > limit) return { oversize: true };
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset);
      if (!count) throw new Error("The checked browser artifact changed.");
      offset += count;
    }
    if (fstatSync(fd).size !== stat.size) throw new Error("The checked browser artifact changed.");
    return { bytes };
  } finally {
    closeSync(fd);
  }
}

export function checkOpenRoomFrontend(root, plan, checks, fixes) {
  let file = "index.html";
  let outcome;
  try {
    const { frontend, fallback } = frontendOutput(root, plan);
    file = safeAssetName(`${frontend}/index.html`) ?? file;
    const files = projectedBrowserFiles(root, join(root, frontend), fallback);
    const read = (name, limit) => readProjectedArtifact(root, files, name, limit);
    outcome = inspectRoomMembership(files, read, GAME_ID_METADATA_BYTES, MAX_BROWSER_FILE_BYTES);
  } catch {
    outcome = unreadableRoomMembership();
  }
  const { status, code, message, action } = outcome;
  record(checks, "frontend", status, code, message);
  if (action) fixes.push({ kind: status === "FAIL" ? "error" : "warning", code, file, reason: message, action });
}

export function defaultEntrypoint(root, entrypoint) {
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
