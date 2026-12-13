import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import scanner from "./sdk-adoption.generated.cjs";

class InputError extends Error {}

function buildDirectory(root, args) {
  if (args.length === 0) return "";
  if (args.length !== 2 || args[0] !== "--build-dir" || !args[1] || args[1].startsWith("--")) {
    throw new InputError("Usage: node sdk-adoption.mjs [--build-dir <directory>]");
  }

  const target = resolve(root, args[1]);
  const local = relative(root, target);
  const segments = local ? local.split(sep) : [];
  if (isAbsolute(local) || segments[0] === "..") {
    throw new InputError("The build directory must be inside the game root.");
  }

  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) {
      throw new InputError("The build path must use directories without symbolic links.");
    }
    if (!info) break;
  }
  return target;
}

function isFullstack(root) {
  const manifest = join(root, "randseed.fullstack.json");
  const info = lstatSync(manifest, { throwIfNoEntry: false });
  if (!info) return false;

  const invalid = "Expected randseed.fullstack.json to be a regular JSON file with a backend object.";
  if (!info.isFile()) throw new InputError(invalid);
  let backend;
  try {
    backend = JSON.parse(readFileSync(manifest, "utf8"))?.backend;
  } catch {
    throw new InputError(invalid);
  }
  if (!backend || typeof backend !== "object" || Array.isArray(backend)) {
    throw new InputError(invalid);
  }
  return true;
}

function gameDataEvidence(fullstack, sources) {
  const result = {
    mark: "not_applicable",
    evidence: [],
    applicability: "UNVERIFIED",
    host: "UNVERIFIED",
  };
  if (!fullstack) return result;

  const serverFiles = sources.filter(({ path }) => /\.(?:cjs|js|mjs|mts|rs|ts|tsx)$/i.test(path));
  const evidence = serverFiles.filter(({ path, content }) => {
    const pattern = /\.rs$/i.test(path)
      ? /\bplatform\s*\.\s*data\s*\(\s*\)/
      : /\bplatform\s*(?:(?:\?\.)?\s*\[\s*(?:"data"|'data')\s*\]|(?:\?\.|\.)\s*data\b)/;
    return pattern.test(content);
  }).slice(0, 3).map(({ path }) => path);
  if (evidence.length > 0) return { ...result, mark: "detected", evidence };

  return {
    ...result,
    mark: scanner.scanIncomplete || serverFiles.length === 0 ? "not_verifiable" : "not_detected",
  };
}

function main(args) {
  const root = process.cwd();
  process.env.BUILD_DIR = buildDirectory(root, args);
  const fullstack = isFullstack(root);
  const sources = scanner.collectSources(root);
  const artifacts = scanner.collectAgentArtifactFiles();
  const { items } = scanner.makeReport(fullstack, sources, artifacts);
  const { workflowVersion, sourceSha256 } = scanner;
  const gameData = gameDataEvidence(fullstack, sources);
  console.log(JSON.stringify({ workflowVersion, sourceSha256, fullstack, items, gameData }));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof InputError ? error.message : "The SDK adoption scan could not read the game files.");
  process.exitCode = 1;
}
