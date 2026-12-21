import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MAX_DIAGNOSTIC_LENGTH = 128 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_RANGE_ALTERNATIVES = 4;
const MANIFEST = "package.json";
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const NAME = "[a-z][a-z0-9._-]{0,63}";
const PART = "(?:0|[1-9][0-9]{0,5})";
const VERSION = `${PART}\\.${PART}\\.${PART}`;
const RELEASE = new RegExp(`^([~^]?)(${VERSION})$`);
const FOUND = new RegExp(`^Found: (${NAME})@(${VERSION})$`);
const PEER = new RegExp(`^peer(?:Optional)? (${NAME})@"([^"]{1,128})" from (${NAME})@(${VERSION})$`);
const CANDIDATE = new RegExp(`^Conflicting peer dependency: (${NAME})@(${VERSION})$`);

function fallback() {
  return {
    kind: "error",
    code: "NPM_PEER_CONFLICT",
    file: MANIFEST,
    reason: "npm reported a peer dependency conflict (ERESOLVE).",
    action: "Compare dependency versions and peer ranges in a trusted checkout. Align the versions and refresh the npm lockfile.",
  };
}

// Handle only exact stable releases and OR combinations of exact, caret and tilde ranges.
function releaseRange(value) {
  if (typeof value !== "string" || value.length > 128) return null;
  const alternatives = value.split("||").map(part => part.trim());
  if (alternatives.length > MAX_RANGE_ALTERNATIVES) return null;
  const matches = alternatives.map(part => RELEASE.exec(part));
  if (matches.some(match => !match)) return null;
  return {
    text: alternatives.join(" || "),
    includes(version) {
      const [major, minor, patch] = version.split(".").map(Number);
      return matches.some(([, operator, minimum]) => {
        if (version === minimum) return true;
        const [minMajor, minMinor, minPatch] = minimum.split(".").map(Number);
        if (major !== minMajor || operator === "") return false;
        const caretAllowsHigherMinor = operator === "^" && major > 0;
        if (minor !== minMinor) return caretAllowsHigherMinor && minor > minMinor;
        const allowsHigherPatch = operator === "~" || major > 0 || minor > 0;
        return allowsHigherPatch && patch > minPatch;
      });
    },
  };
}

function dependency(pkg, name) {
  const matches = [];
  for (const field of DEPENDENCY_FIELDS) {
    const declarations = pkg?.[field];
    if (!declarations || !Object.hasOwn(declarations, name)) continue;
    matches.push({ field: `${field}.${name}`, range: releaseRange(declarations[name]) });
  }
  return matches.length === 1 && matches[0].range ? matches[0] : null;
}

function readManifest(root) {
  try {
    const path = join(root, MANIFEST);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) return null;
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function npmEvidence(output) {
  if (typeof output !== "string" || output.length > MAX_DIAGNOSTIC_LENGTH) return null;
  const lines = output.split(/\r?\n/).map(line => line.replace(/^npm (?:error|ERR!)(?:\s+|$)/, "").trim());
  const indexOf = startsWith => lines.flatMap((line, index) => line.startsWith(startsWith) ? [index] : []);
  const found = indexOf("Found:");
  const conflict = indexOf("Could not resolve dependency:");
  const candidates = indexOf("Conflicting peer dependency:");
  if (found.length !== 1 || conflict.length !== 1 || candidates.length > 1) return null;
  if (found[0] >= conflict[0] || (candidates.length && candidates[0] <= conflict[0] + 1)) return null;

  const installed = FOUND.exec(lines[found[0]]);
  const peer = PEER.exec(lines[conflict[0] + 1]);
  const candidate = candidates.length ? CANDIDATE.exec(lines[candidates[0]]) : null;
  if (!installed || !peer || installed[1] !== peer[1]) return null;
  if (candidates.length && (!candidate || candidate[1] !== installed[1])) return null;

  const [, name, version] = installed;
  const [, , requirement, requester, requesterVersion] = peer;
  return { name, version, requirement, requester, requesterVersion, candidate: candidate?.[2] };
}

export function peerFix(root, output) {
  const evidence = npmEvidence(output);
  if (!evidence) return fallback();

  const pkg = readManifest(root);
  const { name, version, requirement, requester, requesterVersion, candidate } = evidence;
  const direct = dependency(pkg, name);
  const origin = dependency(pkg, requester);
  const required = releaseRange(requirement);
  if (!direct?.range.includes(version) || !origin?.range.includes(requesterVersion) ||
      !required || required.includes(version) || name === requester) return fallback();

  const suggestion = candidate && required.includes(candidate) ? { suggested: candidate } : {};
  return {
    ...fallback(),
    field: direct.field,
    current: direct.range.text,
    required: required.text,
    ...suggestion,
    reason: `${requester}@${requesterVersion} requires ${name} in this range. npm resolved ${name}@${version}.`,
    action: "Set the dependency to a compatible version and refresh the npm lockfile.",
  };
}
