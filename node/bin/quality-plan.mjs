import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

const CONFIG = "randseed.quality.json";
const CAPABILITIES = ["room", "lobbyEntry", "persistence", "guardV2", "authoritativeClock", "purchases", "statistics", "sdk"];
const SCENARIOS = ["cold-start", "multi-room", "slow-io", "clock", "assets", "payments", "version-build"];
const CONFIG_KEYS = ["version", "capabilities", "scenarios", "room", "targetObservationProtocol"];
const ROOM_KEYS = ["players", "options"];
const MAX_CONFIG_BYTES = 16 * 1024;
const MAX_SCENARIO_BYTES = 1024 * 1024;
const MAX_ROOM_PLAYERS = 64;
const PLAYER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const scenarioPath = id => `test/randseed/${id}.test.mjs`;

export function qualityCheck(report, group, status, code, message, action) {
  report.checks.push({ stage: "quality", group, status, code, message });
  if (action) {
    report.fixes.push({
      kind: status === "FAIL" ? "error" : "warning", code, group,
      file: SCENARIOS.includes(group) ? scenarioPath(group) : CONFIG,
      reason: message, action,
    });
  }
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function uniqueList(values, accepts) {
  return Array.isArray(values) && values.every(accepts) && new Set(values).size === values.length;
}

function validRoom(room) {
  if (!object(room) || !Object.keys(room).every(key => ROOM_KEYS.includes(key))) return false;
  const { players, options } = room;
  return (players === undefined || uniqueList(players, id => typeof id === "string" && PLAYER_ID.test(id))
      && players.length > 0 && players.length <= MAX_ROOM_PLAYERS)
    && (options === undefined || object(options));
}

function validConfig(value) {
  if (!object(value) || !Object.keys(value).every(key => CONFIG_KEYS.includes(key))) return false;
  const { version, capabilities, scenarios, room, targetObservationProtocol } = value;
  if (version !== 1) return false;
  if (targetObservationProtocol !== undefined && targetObservationProtocol !== 1 && targetObservationProtocol !== 2) return false;
  if (targetObservationProtocol !== undefined && Object.keys(value).length === 2) return true;
  return uniqueList(capabilities, name => CAPABILITIES.includes(name))
    && uniqueList(scenarios, id => SCENARIOS.includes(id)) && scenarios.length > 0
    && (room === undefined || capabilities.includes("room") && validRoom(room));
}

export function readRegularFile(root, relative, maxBytes) {
  const segments = relative.split("/");
  let path = root;
  for (const [index, segment] of segments.entries()) {
    path = join(path, segment);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return { issue: "missing" };
    const valid = index === segments.length - 1 ? entry.isFile() : entry.isDirectory();
    if (!valid) return { issue: "unsafe" };
  }

  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const entry = fstatSync(fd, { bigint: true });
    if (!entry.isFile()) return { issue: "unsafe" };
    if (entry.size > maxBytes) return { issue: "oversized" };
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > maxBytes) return { issue: "oversized" };
    return { entry, contents: buffer.subarray(0, offset) };
  } finally {
    closeSync(fd);
  }
}

function scenarioIdentity(root, id) {
  try {
    const { issue, entry, contents } = readRegularFile(root, scenarioPath(id), MAX_SCENARIO_BYTES);
    if (issue) return { issue };
    const digest = createHash("sha256").update(contents).digest("hex");
    return { identity: `${entry.dev}:${entry.ino}:${digest}` };
  } catch {
    return { issue: "unreadable" };
  }
}

function inspectScenarios(root, quality, report) {
  for (const id of quality.scenarios) {
    const { issue, identity } = scenarioIdentity(root, id);
    if (issue === "unsafe") {
      qualityCheck(report, id, "FAIL", "QUALITY_SCENARIO_PATH_INVALID", "The scenario path must use regular files and directories.",
        "Replace symbolic links or other unsupported entries along the scenario path.");
    } else if (issue) {
      qualityCheck(report, id, "UNVERIFIED", "QUALITY_SCENARIO_UNAVAILABLE", "The selected scenario file is missing or could not be read within the size limit.",
        "Commit a readable scenario file of at most 1 MiB at the reported path.");
    } else {
      quality.identities.set(id, identity);
    }
  }
}

export function inspectQuality(root, report) {
  let config;
  try {
    const { issue, contents } = readRegularFile(root, CONFIG, MAX_CONFIG_BYTES);
    if (issue === "missing") {
      qualityCheck(report, "config", "N/A", "QUALITY_NOT_CONFIGURED", "No quality configuration. Local gameplay remains unverified.");
      return null;
    }
    if (!issue) config = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contents));
  } catch {
    // Keep parse and filesystem errors out of the report.
  }
  if (!validConfig(config)) {
    qualityCheck(report, "config", "FAIL", "QUALITY_CONFIG_INVALID", "The quality configuration is invalid.",
      "Use a regular version 1 JSON file of at most 16 KiB. Set targetObservationProtocol to numeric 1 or 2 when declaring a target. Use complete capabilities and scenarios with valid synthetic Room settings when opting into gameplay checks.");
    return null;
  }
  qualityCheck(report, "config", "PASS", "QUALITY_CONFIG_READY", "The version 1 quality configuration is valid.");
  const quality = { capabilities: [], scenarios: [], ...config, identities: new Map() };
  if (!quality.scenarios.length) {
    qualityCheck(report, "config", "N/A", "QUALITY_NOT_CONFIGURED",
      "The protocol target is declared without gameplay scenarios. Local gameplay remains unverified.");
  }
  inspectScenarios(root, quality, report);
  return quality;
}

export function scenarioReady(root, quality, id) {
  const expected = quality.identities.get(id);
  return expected !== undefined && scenarioIdentity(root, id).identity === expected;
}
