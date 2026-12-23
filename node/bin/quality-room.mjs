import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultEntrypoint } from "./deploy-artifacts.mjs";
import { qualityCheck } from "./quality-plan.mjs";

const WORKER = fileURLToPath(new URL("./quality-room-worker.mjs", import.meta.url));
const LIMIT_MS = 24_000;
const MAX_OUTPUT = 512;
const NODE_RUNTIME = /^node(?:js)?-?(22|24)?$/;
const ROUTE_RESULT = /^(fail|incomplete) (\/(?:health|manifest|init|tick|isGameOver|onPlayerJoin|onPlayerLeave))$/;
const CHECKER_FILES = ["../dist/validators.js", "../dist/contract-validation.js"];

function unavailable(report, code, message, action = "Use randseed-room integration with a disposable local server.") {
  qualityCheck(report, "room", "UNVERIFIED", code, message, action);
}

function roomSupported(runtime) {
  const match = NODE_RUNTIME.exec(runtime);
  const major = process.versions.node.split(".")[0];
  return process.platform === "linux" && ["22", "24"].includes(major) && match && (!match[1] || match[1] === major);
}

function stageAndRun(root, backend, room, gameplay) {
  const { runtime, entrypoint, port } = backend;
  const source = defaultEntrypoint(root, entrypoint);
  if (!source) return "unavailable";
  const staged = mkdtempSync(join(dirname(root), ".randseed-room-"));
  try {
    const target = join(staged, entrypoint);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source.path, target);
    writeFileSync(join(staged, "manifest.json"),
      JSON.stringify({ runtime, entrypoint, port, healthCheckPath: "/health" }), { flag: "wx" });
    return runWorker(staged, target, port, room, gameplay);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

function runWorker(staged, target, port, room, gameplay) {
  const fixtures = {
    PREFLIGHT_PLAYERS: JSON.stringify(room?.players ?? ["seat-a", "seat-b"]),
    PREFLIGHT_OPTIONS: JSON.stringify(room?.options ?? {}),
  };
  const env = { HOME: staged, TMPDIR: staged, PORT: String(port), RANDSEED_GAME_ID: "local-game", CI: "true" };
  const result = spawnSync(process.execPath, [WORKER, target], {
    cwd: staged, env, timeout: LIMIT_MS, killSignal: "SIGKILL", maxBuffer: MAX_OUTPUT,
    encoding: "utf8", detached: true, input: JSON.stringify({ fixtures, gameplay }), stdio: ["pipe", "pipe", "ignore"],
  });
  if (result.pid) {
    try {
      // Stop surviving processes in the worker's process group even when the worker hit the outer timeout.
      process.kill(-result.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  return result.status === 0 ? result.stdout : "unavailable";
}

function reportResult(report, result) {
  if (result === "pass") {
    qualityCheck(report, "room", "PASS", "QUALITY_ROOM_PASSED", "The staged server passed synthetic Room Host integration. Target host UNVERIFIED.");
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

export function inspectRoom(root, plan, quality, report) {
  if (!quality?.capabilities.includes("room")) return;
  if (report.scope !== "build" || !report.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY" && check.status === "PASS")) {
    unavailable(report, "QUALITY_ROOM_PACKAGE_UNAVAILABLE", "A verified backend package is required for local Room integration.",
      "Run the default preflight on trusted HEAD and resolve any backend packaging checks.");
    return;
  }
  if (!roomSupported(plan?.backend?.runtime)) {
    unavailable(report, "QUALITY_ROOM_RUNTIME_UNSUPPORTED", "Automatic Room integration requires Linux with a matching Node.js 22 or 24 runtime.");
    return;
  }
  if (!CHECKER_FILES.every(file => existsSync(new URL(file, import.meta.url)))) {
    unavailable(report, "QUALITY_ROOM_CHECKER_UNAVAILABLE", "The Room checker needs the built SDK validators.",
      "Build the reviewed SDK checkout or use its prepared Git package, then retry.");
    return;
  }
  let result;
  try {
    result = stageAndRun(root, plan.backend, quality.room, quality.gameplay);
  } catch {
    result = "unavailable";
  }
  reportResult(report, result);
}
