import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { verifyArtifact } from "./verify-cli-release.mjs";

const PACKAGE = "@randseed/cli";
const REGISTRY = "https://registry.npmjs.org/@randseed%2fcli";
const REGISTRY_TIMEOUT_MS = 10_000;
const MAX_REGISTRY_BYTES = 1024 * 1024;
const MAX_UNPACKED_BYTES = 16 * 1024 * 1024;
const TAR_BLOCK = 512;
const MANIFEST = "package/package.json";
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?$/;
const NUMERIC = /^\d+$/;

function tarText(header, start, length) {
  return header.subarray(start, start + length).toString("latin1").split("\0", 1)[0];
}

function tarNumber(header, start, length) {
  const value = tarText(header, start, length).trim();
  if (!/^[0-7]+$/.test(value)) throw new Error("Invalid archive number");
  return Number.parseInt(value, 8);
}

function readMember(header) {
  const type = header[156];
  const prefix = tarText(header, 345, 155);
  const name = [prefix, tarText(header, 0, 100)].filter(Boolean).join("/");
  if ((type !== 0 && type !== 48) || tarText(header, 257, 6) !== "ustar"
      || !/^package\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/.test(name)
      || name.split("/").some(part => part === "." || part === "..")) {
    throw new Error("Unsupported archive entry");
  }
  return { name, mode: tarNumber(header, 100, 8), size: tarNumber(header, 124, 12) };
}

function withoutSource(bytes, sha) {
  let replaced = 0;
  const manifest = bytes.toString("latin1").replace(/("randseedSourceCommit"\s*:\s*")([a-f0-9]{40})(")/g,
    (entry, start, source, end) => {
      if (source !== sha) return entry;
      replaced++;
      return `${start}${end}`;
    });
  if (replaced !== 1) throw new Error("Ambiguous package provenance");
  return Buffer.from(manifest, "latin1");
}

function readArchive(path, sha) {
  const { version } = verifyArtifact(path, sha);
  const contents = gunzipSync(readFileSync(path), { maxOutputLength: MAX_UNPACKED_BYTES });
  const files = new Map();
  let offset = 0;
  while (offset + TAR_BLOCK <= contents.length) {
    const header = contents.subarray(offset, offset + TAR_BLOCK);
    if (header.every(byte => byte === 0)) break;
    const { name, mode, size } = readMember(header);
    const start = offset + TAR_BLOCK;
    offset = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
    if (offset > contents.length || files.has(name)) throw new Error("Invalid archive entries");
    const bytes = contents.subarray(start, start + size);
    files.set(name, { mode, bytes: name === MANIFEST ? withoutSource(bytes, sha) : bytes });
  }
  if (!files.has(MANIFEST) || offset + TAR_BLOCK > contents.length || contents.subarray(offset).some(Boolean)) {
    throw new Error("Invalid archive ending");
  }
  return { version, files };
}

function equivalent(base, candidate) {
  return base.size === candidate.size && [...base].every(([name, entry]) => {
    const other = candidate.get(name);
    return other && entry.mode === other.mode && entry.bytes.equals(other.bytes);
  });
}

function parseVersion(version) {
  const match = typeof version === "string" && version.length <= 64 && SEMVER.exec(version);
  if (!match) throw new Error("Invalid SemVer");
  const prerelease = match[4]?.split(".") ?? [];
  if (prerelease.some(part => part.includes("_") || (NUMERIC.test(part) && part.length > 1 && part.startsWith("0")))) {
    throw new Error("Invalid SemVer prerelease");
  }
  return { core: match.slice(1, 4).map(BigInt), prerelease };
}

function compareIdentifiers(left, right) {
  if (left === right) return 0;
  if (left === undefined || right === undefined) return left === undefined ? -1 : 1;
  if (NUMERIC.test(left) && NUMERIC.test(right)) return BigInt(left) < BigInt(right) ? -1 : 1;
  if (NUMERIC.test(left) !== NUMERIC.test(right)) return NUMERIC.test(left) ? -1 : 1;
  return left < right ? -1 : 1;
}

function compareVersions(left, right) {
  for (const [index, field] of left.core.entries()) {
    if (field !== right.core[index]) return field < right.core[index] ? -1 : 1;
  }
  if (!left.prerelease.length || !right.prerelease.length) {
    return Number(!left.prerelease.length) - Number(!right.prerelease.length);
  }
  for (let index = 0; index < Math.max(left.prerelease.length, right.prerelease.length); index++) {
    const difference = compareIdentifiers(left.prerelease[index], right.prerelease[index]);
    if (difference) return difference;
  }
  return 0;
}

async function registryMetadata(fetchRegistry) {
  const response = await fetchRegistry(REGISTRY, {
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS), redirect: "error",
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (!response.ok || !response.body) throw new Error("Registry metadata unavailable");
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > MAX_REGISTRY_BYTES) throw new Error("Registry metadata too large");
    chunks.push(chunk);
  }
  const metadata = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const versions = metadata?.versions;
  const latest = metadata?.["dist-tags"]?.latest;
  if (metadata?.name !== PACKAGE || !versions || typeof versions !== "object" || Array.isArray(versions)
      || typeof latest !== "string" || !Object.hasOwn(versions, latest)) {
    throw new Error("Incomplete registry metadata");
  }
  for (const [version, manifest] of Object.entries(versions)) {
    parseVersion(version);
    if (manifest?.version !== version) throw new Error("Incomplete registry version");
  }
  return { versions, latest };
}

export async function checkCliVersion(args, fetchRegistry = fetch) {
  if (args.length !== 4) return [1, "FAIL: Provide base and candidate archives followed by their full source SHAs."];
  const [basePath, candidatePath, baseSha, candidateSha] = args;
  let candidateVersion;
  let candidate;
  try {
    const base = readArchive(basePath, baseSha);
    candidate = readArchive(candidatePath, candidateSha);
    const baseVersion = parseVersion(base.version);
    candidateVersion = parseVersion(candidate.version);
    if (equivalent(base.files, candidate.files)) return [0, "PASS: CLI package contents are unchanged."];
    if (compareVersions(candidateVersion, baseVersion) < 0) return [1, "FAIL: CLI version is older than the base."];
  } catch {
    return [1, "FAIL: CLI archive identity, provenance, contents or version is invalid."];
  }
  try {
    const { versions, latest } = await registryMetadata(fetchRegistry);
    if (Object.hasOwn(versions, candidate.version)) return [1, `FAIL: ${PACKAGE}@${candidate.version} is already published.`];
    if (compareVersions(candidateVersion, parseVersion(latest)) <= 0) {
      return [1, `FAIL: CLI version ${candidate.version} must be greater than npm latest ${latest}.`];
    }
    return [0, `PASS: ${PACKAGE}@${candidate.version} is unused and greater than npm latest ${latest}.`];
  } catch {
    return [2, "UNVERIFIED: Could not verify CLI version availability on the public npm registry."];
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [status, message] = await checkCliVersion(process.argv.slice(2));
  (status === 0 ? console.log : console.error)(message);
  process.exitCode = status;
}
