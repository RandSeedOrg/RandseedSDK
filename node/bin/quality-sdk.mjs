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
const REFRESH = "In a clean copy, match CI's Node.js and npm versions, run npm install --package-lock-only --ignore-scripts, review the changes, and verify with npm ci. Commit both files.";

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

function inspectDrift(manifest, lock, report) {
  for (const section of SECTIONS) {
    const declared = specs(manifest, section);
    const locked = specs({ data: lock.data.packages[""] }, section);
    const keys = new Set([...Object.keys(declared), ...Object.keys(locked)]);
    if ([...keys].some(name => !equivalent(name, declared[name], locked[name]))) {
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

function inspectPins(manifest, lock, report) {
  const outcomes = [];
  if (!manifest) return outcomes;
  for (const section of SECTIONS) {
    const declarations = specs(manifest, section);
    for (const name of SDK_NAMES.filter(name => Object.hasOwn(declarations, name))) {
      outcomes.push(inspectPin(manifest, lock, section, name, report));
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
  if (manifest && lock) inspectDrift(manifest, lock, report);
  const outcomes = inspectPins(manifest, lock, report);
  const cargoOutcome = inspectCargo(root, readText, report);
  if (cargoOutcome) outcomes.push(cargoOutcome);
  if (!quality?.capabilities.includes("sdk")) return;
  if (outcomes.includes("FAIL")) {
    qualityCheck(report, "sdk", "FAIL", "SDK_PIN_MISMATCH", "Resolve the reported SDK declaration or lockfile findings.");
  } else if (outcomes.length && outcomes.every(status => status === "PASS")) {
    qualityCheck(report, "sdk", "PASS", "SDK_PINS_MATCH", "Declared SDK sources match exact versions or commits in the supported lockfiles. Confirm compatibility separately.");
  } else {
    qualityCheck(report, "sdk", "UNVERIFIED", "SDK_PIN_EVIDENCE_UNAVAILABLE",
      "Readable declarations and supported npm or Cargo lockfiles are required to verify the SDK identities.",
      "Review the declared SDKs and the selected package manager's lockfile. Verify pins manually when this lockfile is unsupported.");
  }
}
