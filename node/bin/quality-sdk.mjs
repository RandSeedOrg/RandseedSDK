import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { inspectCargo } from "./quality-cargo.mjs";
import { qualityCheck } from "./quality-plan.mjs";

const MANIFEST = "package.json";
const LOCKFILE = "package-lock.json";
const GAME_SDK = "@randseed/game-sdk";
const SERVER_SDK = "@randseed/server-sdk";
const SDK_NAMES = [GAME_SDK, SERVER_SDK];
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_SPEC_BYTES = 512;
const GIT_SOURCE = /^(?:github:|(?:git\+)?https:\/\/github\.com\/|git\+ssh:\/\/git@github\.com\/)RandSeedOrg\/RandseedSDK(?:\.git)?(?:#([^#]+))?$/i;
const GIT_SHA = /^[0-9a-f]{40}$/i;
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;
const LEGACY_SERVER = "SERVER_SDK_NPM_DEPRECATED";
const SERVER_LOCK_KEY = `node_modules/${SERVER_SDK}`;
const SERVER_GIT_URL = "git+https://github.com/RandSeedOrg/RandseedSDK.git";
const SERVER_GUIDE = "https://github.com/RandSeedOrg/RandseedSDK/blob/main/node/README.md#install-from-github";
const NPM_DIST_TAG = /^[a-z0-9_][a-z0-9_.~-]*$/i;
const NPM_RANGE_TERM = /^(?:[<>]=?|[~^=])?v?(?:[0-9]+|x|\*)(?:\.(?:[0-9]+|x|\*)){0,2}(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i;
const OWN_NPM_ALIAS = /^npm:@randseed\/server-sdk(?:@(.*))?$/i;
const SERVER_TARBALL = /^\/@randseed\/server-sdk\/-\/server-sdk-[\da-z.+-]+\.tgz$/i;
const REFRESH = "In a clean copy, match CI's Node.js and npm versions, run npm install --package-lock-only --ignore-scripts, review the changes, and verify with npm ci. Commit both files.";
const SERVER_INSTALL = 'test -n "${sdk_dir:-}" && printf "%s\\n" "${sdk_sha:-}" | grep -Eq "^[0-9a-f]{40}$" '
  + '&& test "$(git -C "$sdk_dir" rev-parse --verify \'HEAD^{commit}\')" = "$sdk_sha" '
  + `&& npm install --save-exact "${SERVER_GIT_URL}#$sdk_sha" --no-audit --no-fund`;
const LEGACY_SERVER_ACTION = [
  `Use ${SERVER_GIT_URL}#<reviewed-full-sha> and keep the @randseed/server-sdk import.`,
  `Follow ${SERVER_GUIDE} to review the exact commit, lockfile, dependencies and install scripts. The Git install can run those scripts.`,
  "Set sdk_dir and sdk_sha from the reviewed SDK checkout. Then run the following command from the game root.",
  SERVER_INSTALL,
  "Confirm package.json and package-lock.json record the reviewed Git source and the same full SHA. Verify with npm ci, commit both files, and rerun full preflight on trusted committed HEAD.",
].join("\n");

export const legacyServerGuidance = [LEGACY_SERVER, {
  repairSteps: [LEGACY_SERVER_ACTION],
  acceptanceCriteria: [
    "The Node Server SDK declaration points to the official Git repository and the lock resolves the reviewed full commit.",
    "npm ci succeeds and full preflight no longer reports SERVER_SDK_NPM_DEPRECATED.",
  ],
}];

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasRegularParents(root, file) {
  for (const part of file.split("/").slice(0, -1)) {
    if (!/^[a-z0-9_-][a-z0-9_.-]*$/i.test(part)) return false;
    root = join(root, part);
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return false;
  }
  return true;
}

function readText(root, file, maxBytes = MAX_JSON_BYTES) {
  const path = join(root, file);
  let fd;
  try {
    if (!hasRegularParents(root, file)) return null;
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (!info.isFile() || info.size > maxBytes) return null;
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset !== stat.size) return null;
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readDocument(root, file) {
  const source = readText(root, file);
  try {
    const data = JSON.parse(source);
    return object(data) ? { data, source } : null;
  } catch {
    return null;
  }
}

function lineFor(document, key) {
  const label = JSON.stringify(key);
  const first = document.source.indexOf(label);
  if (first < 0 || document.source.indexOf(label, first + label.length) !== -1) return undefined;
  return document.source.slice(0, first).split(/\r\n?|\n/).length;
}

function warn(report, document, file, field, key, code, reason, action) {
  const line = lineFor(document, key);
  report.fixes.push({ kind: "warning", code, file, field, ...(line ? { line } : {}), reason, action });
}

function gitRef(value) {
  if (typeof value !== "string" || value.length > MAX_SPEC_BYTES || value !== value.trim()) return undefined;
  const match = GIT_SOURCE.exec(value);
  if (!match) return undefined;
  const ref = match[1] ?? "";
  if (ref === "" || ref === "main") return ref;
  return GIT_SHA.test(ref) ? ref.toLowerCase() : undefined;
}

function matchesResolvedGit(ref, resolved) {
  const commit = gitRef(resolved);
  return GIT_SHA.test(commit ?? "") && (ref === "" || ref === "main" || commit === ref);
}

function releasePin(value) {
  if (typeof value !== "string" || value.length > MAX_SPEC_BYTES || value !== value.trim()) return undefined;
  const match = RELEASE.exec(value);
  return match && !match[1]?.split(".").some(part => /^0\d+$/.test(part)) ? value : undefined;
}

function specs(document, section) {
  const value = document.data[section];
  return object(value) ? value : {};
}

function equivalent(name, declared, locked) {
  if (declared === locked) return true;
  if (name !== SERVER_SDK) return false;
  const ref = gitRef(declared);
  return ref !== undefined && ref === gitRef(locked);
}

function registryTerm(value) {
  const terms = value.trim().replace(/([<>]=?|[~^=])\s+/g, "$1").split(/\s+/);
  if (terms.length === 3 && terms[1] === "-") {
    return [terms[0], terms[2]].every(term => NPM_RANGE_TERM.test(term));
  }
  return terms.every(term => NPM_RANGE_TERM.test(term));
}

function registrySelector(value) {
  if (value === "") return true;
  if (NPM_DIST_TAG.test(value) && !/\.(?:tgz|tar(?:\.gz)?)$/i.test(value)) return true;
  return value.split(/\s*\|\|\s*/).every(registryTerm);
}

function officialServerTarball(value) {
  if (typeof value !== "string" || value.length > MAX_SPEC_BYTES || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.hostname === "registry.npmjs.org" && !url.port
      && SERVER_TARBALL.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

function registryServerSpec(value, otherArchive) {
  if (typeof value !== "string" || value !== value.trim() || value.length > MAX_SPEC_BYTES) return false;
  if (officialServerTarball(value)) return true;
  if (otherArchive) return false;
  const alias = OWN_NPM_ALIAS.exec(value);
  return registrySelector(alias ? alias[1] ?? "" : value);
}

function legacyServerSites(manifest, lock) {
  const sites = new Map();
  if (!manifest) return sites;
  const entry = lock?.data.packages[SERVER_LOCK_KEY];
  if (entry?.link === true) return sites;
  const legacyLock = officialServerTarball(entry?.resolved) ? {
    document: lock, file: LOCKFILE, field: `packages["${SERVER_LOCK_KEY}"].resolved`, key: SERVER_LOCK_KEY,
    reason: "The npm lockfile still resolves the direct Node Server SDK to its retired npm registry distribution.",
  } : null;
  for (const section of SECTIONS) {
    const value = specs(manifest, section)[SERVER_SDK];
    const locked = lock && specs({ data: lock.data.packages[""] }, section)[SERVER_SDK];
    const otherArchive = !legacyLock && value === locked && /^https?:\/\//i.test(entry?.resolved ?? "");
    if (registryServerSpec(value, otherArchive)) {
      sites.set(section, {
        document: manifest, file: MANIFEST, field: `${section}.${SERVER_SDK}`, key: SERVER_SDK,
        reason: "This direct Node Server SDK dependency selects its retired npm registry distribution.",
      });
    } else if (legacyLock && gitRef(value) !== undefined) sites.set(section, legacyLock);
  }
  return sites;
}

function emitLegacyServerSites(report, sites) {
  for (const { document, file, field, key, reason } of new Set(sites.values())) {
    const line = lineFor(document, key);
    const location = { file, field, ...(line && { line }) };
    report.checks.push({
      stage: "config", status: "FAIL", code: LEGACY_SERVER, ...location,
      message: `${file}${line ? `:${line}` : ""} ${reason}`,
    });
    report.fixes.push({ kind: "error", code: LEGACY_SERVER, ...location, reason, action: LEGACY_SERVER_ACTION });
  }
}

function inspectDrift(manifest, lock, report, legacy) {
  for (const section of SECTIONS) {
    const declared = specs(manifest, section);
    const locked = specs({ data: lock.data.packages[""] }, section);
    const keys = new Set([...Object.keys(declared), ...Object.keys(locked)]);
    if ([...keys].some(name => !(name === SERVER_SDK && legacy.has(section)) && !equivalent(name, declared[name], locked[name]))) {
      warn(report, manifest, MANIFEST, section, section, "NPM_ROOT_LOCK_DRIFT",
        "Direct dependency declarations differ from the root record in package-lock.json.", REFRESH);
    }
  }
}

function inspectPin(manifest, lock, section, name, report) {
  const server = name === SERVER_SDK;
  const readPin = server ? gitRef : releasePin;
  const value = specs(manifest, section)[name];
  const pin = readPin(value);
  if (pin === undefined) {
    const advice = server
      ? "Use the public RandSeedOrg/RandseedSDK repository root with its default branch, #main, or a reviewed full Git commit."
      : "Pin an exact published npm release of the browser SDK.";
    warn(report, manifest, MANIFEST, `${section}.${name}`, name, "SDK_PIN_REQUIRED",
      "The SDK declaration does not identify a supported exact pin.", `${advice} ${REFRESH}`);
    return "FAIL";
  }
  if (!lock) return "UNVERIFIED";
  const packages = lock.data.packages;
  const key = `node_modules/${name}`;
  const entry = packages[key];
  const resolved = server ? entry?.resolved : entry?.version;
  const locked = specs({ data: packages[""] }, section)[name];
  if (readPin(locked) !== pin) {
    warn(report, lock, LOCKFILE, `packages[""].${section}.${name}`, name, "SDK_LOCK_PIN_MISMATCH",
      "The npm root SDK declaration is missing or differs from the package.json pin.", REFRESH);
    return "FAIL";
  }
  const matches = server ? matchesResolvedGit(pin, resolved) : readPin(resolved) === pin;
  if (entry?.link !== true && matches) return "PASS";
  warn(report, lock, LOCKFILE, `packages["${key}"]`, key, "SDK_LOCK_PIN_MISMATCH",
    "The resolved npm SDK entry is missing or does not match the required source and version evidence.", REFRESH);
  return "FAIL";
}

function inspectPins(manifest, lock, report, legacy) {
  const outcomes = [];
  if (!manifest) return outcomes;
  for (const section of SECTIONS) {
    const declarations = specs(manifest, section);
    for (const name of SDK_NAMES.filter(name => Object.hasOwn(declarations, name))) {
      if (name !== SERVER_SDK || !legacy.has(section)) outcomes.push(inspectPin(manifest, lock, section, name, report));
    }
  }
  return outcomes;
}

function npmLock(root, plan) {
  if (plan?.manager !== "npm" || !plan.frozen) return null;
  const lock = readDocument(root, LOCKFILE);
  if (![2, 3].includes(lock?.data.lockfileVersion) || !object(lock.data.packages?.[""])) return null;
  return lock;
}

export function inspectSdk(root, plan, quality, report) {
  const manifest = readDocument(root, MANIFEST);
  const lock = npmLock(root, plan);
  const legacy = legacyServerSites(manifest, lock);
  emitLegacyServerSites(report, legacy);
  if (manifest && lock) inspectDrift(manifest, lock, report, legacy);
  const outcomes = inspectPins(manifest, lock, report, legacy);
  const cargoOutcome = inspectCargo(root, readText, report);
  if (cargoOutcome) outcomes.push(cargoOutcome);
  if (!quality?.capabilities.includes("sdk")) return;
  if (outcomes.includes("FAIL")) {
    qualityCheck(report, "sdk", "FAIL", "SDK_PIN_MISMATCH", "Resolve the reported SDK declaration or lockfile findings.");
  } else if (legacy.size && !outcomes.includes("UNVERIFIED")) {
    return;
  } else if (outcomes.length && outcomes.every(status => status === "PASS")) {
    qualityCheck(report, "sdk", "PASS", "SDK_PINS_MATCH", "Declared SDK sources match exact versions or commits in the supported lockfiles. Confirm compatibility separately.");
  } else {
    qualityCheck(report, "sdk", "UNVERIFIED", "SDK_PIN_EVIDENCE_UNAVAILABLE",
      "Readable declarations and supported npm or Cargo lockfiles are required to verify the SDK identities.",
      "Review the declared SDKs and the selected package manager's lockfile. Verify pins manually when this lockfile is unsupported.");
  }
}
