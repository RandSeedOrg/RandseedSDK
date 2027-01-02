import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultEntrypoint } from "./deploy-artifacts.mjs";
import { qualityCheck } from "./quality-plan.mjs";

const WORKER = fileURLToPath(new URL("./quality-room-worker.mjs", import.meta.url));
const LIMIT_MS = 24_000;
// The worker returns the validated list (up to 64 names of 64 bytes) and status.
const MAX_OUTPUT = 8_192;
const VERSION_TIMEOUT_MS = 1_000;
const VERSION_MAX_OUTPUT = 128;
const NODE_RUNTIME = /^node(?:js-|-)?(22|24)$/;
const NODE_DIRECTORIES = ["/usr/bin", "/usr/local/bin"];
const ROUTE_RESULT = /^(fail|incomplete|result_roster) (\/(?:health|manifest|init|tick|isGameOver|onPlayerJoin|onPlayerLeave))$/;
const CHECKER_FILES = ["../dist/validators.js", "../dist/contract-validation.js"];

function unavailable(report, code, message, action = "Use randseed-room integration with a disposable local server.") {
  qualityCheck(report, "room", "UNVERIFIED", code, message, action);
}

function runtimeMajor(runtime) {
  // The host maps the unsuffixed aliases to its fixed Node.js 22 runtime.
  return runtime === "node" || runtime === "nodejs" ? "22" : NODE_RUNTIME.exec(runtime)?.[1];
}

function protectedPath(path, directory) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || info.uid !== 0 || (info.mode & 0o022) !== 0) return false;
  return directory ? info.isDirectory() : info.isFile() && (info.mode & 0o111) !== 0;
}

function systemNodeVersion(executable) {
  try {
    // Walk from root to leaf without following symlinks through an unchecked parent.
    let current = sep;
    if (!protectedPath(current, true)) return;
    for (const part of dirname(executable).split(sep).filter(Boolean)) {
      current = join(current, part);
      if (!protectedPath(current, true)) return;
    }
    if (!protectedPath(executable, false)) return;
    const result = spawnSync(executable, ["--version"], {
      cwd: sep, env: {}, timeout: VERSION_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: VERSION_MAX_OUTPUT,
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    });
    if (result.status === 0) return /^v((?:22|24)\.\d+\.\d+)\r?\n$/.exec(result.stdout)?.[1];
  } catch {
    return undefined;
  }
}

function inside(path, directory) {
  return path === directory || path.startsWith(directory.endsWith(sep) ? directory : directory + sep);
}

function selectRoomNode(major, root) {
  if (process.platform !== "linux" || !major) return;
  const version = process.versions.node;
  if (version.split(".")[0] === major) return { executable: process.execPath, version };
  let excluded;
  try {
    excluded = [realpathSync(process.cwd()), realpathSync(root)];
  } catch {
    return;
  }
  for (const directory of NODE_DIRECTORIES) {
    for (const name of [`node${major}`, "node"]) {
      const executable = join(directory, name);
      if (excluded.some(path => inside(executable, path))) continue;
      const installed = systemNodeVersion(executable);
      if (installed?.split(".")[0] === major) return { executable, version: installed };
    }
  }
}

function stageAndRun(root, backend, room, preflight, executable) {
  const { runtime, entrypoint, port } = backend;
  const source = defaultEntrypoint(root, entrypoint);
  if (!source) return { result: "unavailable" };
  const staged = mkdtempSync(join(dirname(root), ".randseed-room-"));
  try {
    const target = join(staged, entrypoint);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source.path, target);
    writeFileSync(join(staged, "manifest.json"),
      JSON.stringify({ runtime, entrypoint, port, healthCheckPath: "/health" }), { flag: "wx" });
    return runWorker(staged, target, port, room, preflight, executable);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

function runWorker(staged, target, port, room, preflight, executable) {
  const fixtures = {
    PREFLIGHT_PLAYERS: JSON.stringify(room?.players ?? ["seat-a", "seat-b"]),
    PREFLIGHT_OPTIONS: JSON.stringify(room?.options ?? {}),
  };
  const env = { HOME: staged, TMPDIR: staged, PORT: String(port), RANDSEED_GAME_ID: "local-game", CI: "true" };
  const result = spawnSync(executable, [WORKER, target], {
    cwd: staged, env, timeout: LIMIT_MS, killSignal: "SIGKILL", maxBuffer: MAX_OUTPUT,
    encoding: "utf8", detached: true, input: JSON.stringify({ fixtures, preflight }), stdio: ["pipe", "pipe", "ignore"],
  });
  if (result.pid) {
    try {
      // Stop surviving processes in the worker's process group even when the worker hit the outer timeout.
      process.kill(-result.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  return result.status === 0 ? JSON.parse(result.stdout) : { result: "unavailable" };
}

function reportResult(report, result, version) {
  if (result === "pass") {
    qualityCheck(report, "room", "PASS", "QUALITY_ROOM_PASSED",
      `The staged server passed synthetic Room Host integration on Node.js ${version}. Target host UNVERIFIED.`);
    return;
  }
  if (result === "gameplay_manifest") {
    qualityCheck(report, "room", "FAIL", "QUALITY_ROOM_GAMEPLAY_MANIFEST_MISMATCH",
      "The staged server's GET /manifest did not match the declared gameplay mode.",
      "Align the intended Guard v2 list with the profile without removing existing guarded intents. Leave a legacy manifest unprofiled until migration is verified. A real-time profile requires a strict manifest with no guard fields. Rebuild and rerun preflight.");
    report.fixes.at(-1).file = "randseed.gameplay.json";
    return;
  }
  const route = ROUTE_RESULT.exec(result);
  if (route?.[1] === "result_roster") {
    qualityCheck(report, "room", "FAIL", "QUALITY_ROOM_RESULT_ROSTER_MISMATCH",
      `The staged server returned a Result Unit with a participant outside the assigned match roster or a different match identity at ${route[2]}.`,
      "Use the active match ID and only assigned player IDs in resultUnits. Keep unallocated bot identities in game state or the match summary. Verify terminal events with synthetic players and rerun preflight.");
    return;
  }
  if (route?.[1] === "fail") {
    qualityCheck(report, "room", "FAIL", "QUALITY_ROOM_CONTRACT_FAILED", `The local server rejected or violated the Room contract at ${route[2]}.`,
      "Check that callback against the Room Host v1 contract with a synthetic match and rerun preflight.");
    return;
  }
  if (result === "fixture") {
    unavailable(report, "QUALITY_ROOM_FIXTURE_UNAVAILABLE", "The synthetic Room fixture does not satisfy the server requirements.",
      "Set room.players and room.options to safe synthetic inputs in randseed.quality.json.");
    return;
  }
  if (result === "startup") {
    unavailable(report, "QUALITY_ROOM_STARTUP_UNAVAILABLE", "The packaged server did not open a verifiable loopback listener.",
      "Bundle the server into a self-contained entrypoint that listens on PORT and starts with synthetic inputs.");
    return;
  }
  unavailable(report, "QUALITY_ROOM_EVIDENCE_UNAVAILABLE",
    route ? `The local checker could not complete the request at ${route[2]}.` : "The local Room checker did not return a usable result.");
}

function reportMissingRuntime(report, runtime, major) {
  if (!major) {
    unavailable(report, "QUALITY_ROOM_RUNTIME_UNSUPPORTED",
      "Automatic Room integration is available for fixed Node.js game servers on Linux.");
    return;
  }
  unavailable(report, "QUALITY_ROOM_RUNTIME_UNSUPPORTED",
    `The declared backend runtime ${runtime} requires a trusted matching Node.js ${major} interpreter on Linux for local Room integration.`,
    `Run preflight using trusted Node.js ${major} on Linux, or provide it in a trusted system installation. Keep the declared backend runtime.`);
}

function inspectSelectedRoom(root, plan, quality, report, guardV2) {
  if (report.scope !== "build" || !report.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY" && check.status === "PASS")) {
    unavailable(report, "QUALITY_ROOM_PACKAGE_UNAVAILABLE", "A verified backend package is required for local Room integration.",
      "Run the default preflight on trusted HEAD and resolve any backend packaging checks.");
    return;
  }
  const runtime = plan?.backend?.runtime;
  const major = runtimeMajor(runtime);
  const node = selectRoomNode(major, root);
  if (!node) {
    reportMissingRuntime(report, runtime, major);
    return;
  }
  if (!CHECKER_FILES.every(file => existsSync(new URL(file, import.meta.url)))) {
    unavailable(report, "QUALITY_ROOM_CHECKER_UNAVAILABLE", "The Room checker needs the built SDK validators.",
      "Build the reviewed SDK checkout or use its prepared Git package, then retry.");
    return;
  }
  let evidence;
  try {
    const preflight = { gameplay: quality.gameplay, guardV2, lobbyEntry: quality.capabilities.includes("lobbyEntry") };
    evidence = stageAndRun(root, plan.backend, quality.room, preflight, node.executable);
  } catch {
    evidence = { result: "unavailable" };
  }
  reportResult(report, evidence.result, node.version);
  return evidence;
}

function reportGuardManifest(report, required, guard, selected) {
  if (!required) {
    if (guard === "legacy") report.fixes.push({
      kind: "warning", code: "QUALITY_GUARD_LEGACY_REVIEW", group: "guardV2", file: "randseed.quality.json",
      reason: "The staged server uses a versionless guarded action list and legacy tick admission.",
      action: "Review the game's authoritative state checks and timeout ordering before migrating to Guard v2.",
    });
    return;
  }
  if (guard === "v2") {
    qualityCheck(report, "guardV2", "PASS", "QUALITY_GUARD_V2_MANIFEST_PASSED",
      "The staged server's GET /manifest declared Guard v2 with a valid guarded action list. Game-specific Guard enforcement requires separate tests.");
    return;
  }
  if (guard === "legacy" || guard === "mismatch") {
    qualityCheck(report, "guardV2", "FAIL", "QUALITY_GUARD_V2_MANIFEST_MISMATCH",
      "The staged server's GET /manifest must declare guardedHumanActionsVersion: 2 and a valid guardedHumanActions list.",
      "Align the served manifest with Guard v2 after verifying the guarded handlers. If the game still uses legacy admission, omit guardV2 from randseed.quality.json until it is migrated.");
    return;
  }
  qualityCheck(report, "guardV2", "UNVERIFIED", "QUALITY_GUARD_V2_MANIFEST_UNVERIFIED",
    "The staged server's Guard v2 manifest could not be verified.",
    selected
      ? "Run the default preflight on trusted HEAD and resolve any Room integration prerequisites."
      : "Select the room capability in randseed.quality.json and run the default preflight on trusted HEAD.");
}

function reportLobbyEntry(report, evidence) {
  const group = "lobbyEntry";
  if (evidence === "verified") {
    qualityCheck(report, group, "PASS", "QUALITY_LOBBY_ENTRY_PASSED",
      "The staged Node.js server returned the exact Lobby entry decision on loopback. Target host and game rules UNVERIFIED.");
    return;
  }
  if (evidence === "unsupported") {
    qualityCheck(report, group, "FAIL", "QUALITY_LOBBY_ENTRY_UNSUPPORTED",
      "The selected staged server does not serve the Node.js exact Lobby entry callback.",
      "Use a reviewed Node SDK with authorizeLobbyEntry and verify the game callback on the staged server.");
    return;
  }
  if (evidence === "invalid") {
    qualityCheck(report, group, "FAIL", "QUALITY_LOBBY_ENTRY_CONTRACT_FAILED",
      "The staged server rejected the synthetic callback request or returned an invalid Lobby decision.",
      "Implement a read-only authorizeLobbyEntry callback that returns an object containing only a boolean allowed field.");
    return;
  }
  qualityCheck(report, group, "UNVERIFIED", "QUALITY_LOBBY_ENTRY_UNVERIFIED",
    "The local Lobby entry probe did not obtain a usable decision.",
    "Select room and run build preflight on trusted HEAD with a supported local Node.js server and synthetic fixture.");
}

export function inspectRoom(root, plan, quality, report) {
  if (quality) {
    delete quality.guardV2Actions;
    delete quality.roomClockSupported;
  }
  const selected = quality?.capabilities.includes("room");
  const guardV2 = quality?.capabilities.includes("guardV2");
  const evidence = selected ? inspectSelectedRoom(root, plan, quality, report, guardV2) : undefined;
  if (guardV2 && evidence?.guard === "v2" && evidence.guardActions) {
    quality.guardV2Actions = evidence.guardActions;
  }
  if (quality?.capabilities.includes("authoritativeClock") && evidence?.guard === "v2") {
    quality.roomClockSupported = true;
  }
  reportGuardManifest(report, guardV2, evidence?.guard, selected);
  if (quality?.capabilities.includes("lobbyEntry")) reportLobbyEntry(report, evidence?.lobbyEntry);
}
