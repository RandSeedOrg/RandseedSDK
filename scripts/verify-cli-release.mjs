import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "RandSeedOrg/RandseedSDK";
const PACKAGE_SOURCE = `git+https://github.com/${REPOSITORY}.git`;
const PUBLIC_REGISTRY = "https://registry.npmjs.org";
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FILE = "package/package.json";
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const COMMAND_TIMEOUT_MS = 10_000;

class ReleaseError extends Error {}

function requireCommit(sha) {
  if (typeof sha !== "string" || sha.length !== 40 || !SHA.test(sha)) {
    throw new ReleaseError("Use the full RandseedSDK commit SHA supplied by GitHub Actions.");
  }
}

export function verifyRequest(env) {
  requireCommit(env.GITHUB_SHA);
  if (env.GITHUB_REPOSITORY !== REPOSITORY || env.GITHUB_REF !== "refs/heads/main") {
    throw new ReleaseError("CLI releases require the main branch of RandSeedOrg/RandseedSDK.");
  }
  if (!["beta", "latest"].includes(env.NPM_TAG)) throw new ReleaseError("Select beta or latest for the npm tag.");
  if (!["true", "false"].includes(env.PUBLISH)) throw new ReleaseError("Select whether to publish.");
}

function tar(args) {
  return execFileSync("tar", args, {
    encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, maxBuffer: MAX_MANIFEST_BYTES, stdio: ["ignore", "pipe", "pipe"],
  });
}

function readManifest(archive) {
  const members = tar(["--list", "--file", archive]).split("\n");
  if (members.filter(member => member === FILE).length !== 1) {
    throw new ReleaseError("Expected one manifest in the CLI artifact.");
  }
  return JSON.parse(tar(["--extract", "--to-stdout", "--file", archive, FILE]));
}

function checkManifest(manifest, sha) {
  if (manifest?.name !== "@randseed/cli" || typeof manifest.version !== "string"
      || manifest.version.length > 64 || manifest.version.trim() !== manifest.version
      || !VERSION.test(manifest.version) || (manifest.private !== undefined && manifest.private !== false)
      || manifest.repository?.type !== "git" || manifest.repository.url !== PACKAGE_SOURCE
      || manifest.randseedSourceCommit !== sha) {
    throw new ReleaseError("CLI package identity or SDK source does not match verification.");
  }
  if (!manifest.bin || Object.keys(manifest.bin).length !== 1 || manifest.bin.randseed !== "node/bin/randseed.mjs") {
    throw new ReleaseError("The CLI package must expose exactly the randseed command.");
  }
  const forbidden = ["scripts", "dependencies", "devDependencies", "optionalDependencies",
    "bundledDependencies", "bundleDependencies", "peerDependencies"];
  if (forbidden.some(field => Object.hasOwn(manifest, field))) {
    throw new ReleaseError("The CLI package must be self-contained without install or release hooks.");
  }
  for (const [key, value] of Object.entries(manifest.publishConfig ?? {})) {
    if (key === "access" && value === "public") continue;
    if (key === "registry" && [PUBLIC_REGISTRY, `${PUBLIC_REGISTRY}/`].includes(value)) continue;
    throw new ReleaseError("The CLI package must publish only to the public npm registry.");
  }
}

export function verifyArtifact(archive, sha, expected) {
  requireCommit(sha);
  const stat = lstatSync(archive);
  if (!stat.isFile() || !stat.size || stat.size > MAX_ARCHIVE_BYTES) throw new ReleaseError("Invalid CLI artifact file.");
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  if (expected && (!DIGEST.test(expected.sha256 ?? "") || expected.sha256 !== sha256)) {
    throw new ReleaseError("CLI artifact digest does not match verification.");
  }
  const manifest = readManifest(archive);
  checkManifest(manifest, sha);
  if (expected && expected.version !== manifest.version) {
    throw new ReleaseError("CLI artifact version does not match verification.");
  }
  return { sha256, version: manifest.version };
}

function main([command, path, ...extra], env) {
  verifyRequest(env);
  if (extra.length || (command === "request" ? path !== undefined : !path)) {
    throw new ReleaseError("Provide the expected release verification arguments.");
  }
  if (command === "request") return;
  if (command === "publish") {
    if (env.PUBLISH !== "true") throw new ReleaseError("Live publication was not requested.");
    return verifyArtifact(path, env.GITHUB_SHA, { sha256: env.CLI_DIGEST, version: env.CLI_VERSION });
  }
  if (command !== "artifact") throw new ReleaseError("Expected a CLI release verification operation.");
  const { sha256, version } = verifyArtifact(path, env.GITHUB_SHA);
  appendFileSync(env.GITHUB_OUTPUT, `sha256=${sha256}\nversion=${version}\n`);
  console.log(`Verified @randseed/cli@${version} from RandseedSDK ${env.GITHUB_SHA} (SHA-256 ${sha256}).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (error) {
    // Do not disclose raw subprocess, package metadata or filesystem errors.
    console.error(error instanceof ReleaseError ? error.message : "CLI release verification failed.");
    process.exitCode = 1;
  }
}
