import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ORIGINAL = "51a8ac0939853bebbf6d0c84efa19262f2ab6245";
const UPDATED = "b758aec86afaf29b50b1e92542f013b29403c3f4";
const CLI = fileURLToPath(new URL("../node/bin/randseed.mjs", import.meta.url));
const TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const ROOM_SOURCE = "server/game/randseedGameServer.ts";
const ROOM_REVIEW = ["QUALITY_ROOM_REVIEW", "randseed.quality.json"];
const SHELL_SOURCE = "src/services/live/randseedSdkRuntime.ts";
const ROOM_ADAPTER = "src/services/live/randseedRoomAdapter.ts";
const OBSERVATION_FIX = "SOURCE_ROOM_OBSERVATION_REVIEW";
const OBSERVATION_CHECK = "ROOM_OBSERVATION_TARGET_UNVERIFIED";
const ORIGINAL_WARNINGS = [
  ...[
    "src/App.tsx", "src/components/BoardSidePanel.tsx", "src/components/ChessBoard3D.tsx",
    "src/i18n/translations.ts", "src/shared/chessEngine.ts", "src/three/chessMaterials.ts",
    "src/three/chessPieces3D.ts",
  ].map(file => ["SOURCE_FILE_LENGTH", file, 501]),
  ["SOURCE_SHELL_ESCAPE", SHELL_SOURCE, 106],
  ...[195, 218, 271, 292].map(line => ["SOURCE_ROOM_AWAIT_IO", ROOM_SOURCE, line]),
  ["SOURCE_ROOM_WALL_CLOCK", ROOM_SOURCE, 280],
  ["SOURCE_ROOM_RECONNECT_REVIEW", ROOM_ADAPTER, 191],
  [OBSERVATION_FIX, ROOM_ADAPTER, 187],
  ROOM_REVIEW,
];
const UPDATED_WARNINGS = [
  ["SOURCE_SHELL_ESCAPE", SHELL_SOURCE, 107],
  ["SOURCE_ROOM_CLOCK_REVIEW", "server/game/clockController.ts", 104],
  ["SOURCE_ROOM_SETTLEMENT_REVIEW", ROOM_SOURCE, 287],
  ["SOURCE_ROOM_RECONNECT_REVIEW", ROOM_ADAPTER, 194],
  [OBSERVATION_FIX, ROOM_ADAPTER, 190],
  ROOM_REVIEW,
];
const RESOLVED = new Set(["SOURCE_FILE_LENGTH", "SOURCE_ROOM_AWAIT_IO", "SOURCE_ROOM_WALL_CLOCK"]);
const EXPECTED = new Map([[ORIGINAL, ORIGINAL_WARNINGS], [UPDATED, UPDATED_WARNINGS]]);

function run(cwd, command, args, input, expectedStatus = 0) {
  const env = {
    PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0",
  };
  const result = spawnSync(command, args, {
    cwd, env, input, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES,
    killSignal: "SIGKILL", stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.error || result.status !== expectedStatus) throw new Error("Unable to run the regression check.");
  return result.stdout;
}

function git(cwd, args, input) {
  return run(cwd, "git", ["--no-optional-locks", "--no-replace-objects",
    "-c", "core.fsmonitor=false", ...args], input);
}

function readEntry(root, entry) {
  const match = /^(10064[04]|100755) ([0-9a-f]{40}) 0\t([^\r\n]+)$/.exec(entry);
  if (!match) throw new Error("Unexpected Git entry.");
  const [, mode, hash, file] = match;
  const path = join(root, file);
  const stat = lstatSync(path);
  const executable = Boolean(stat.mode & 0o100);
  if (!stat.isFile() || realpathSync(path) !== path
      || (process.platform !== "win32" && executable !== (mode === "100755"))) {
    throw new Error("Expected an unchanged regular file.");
  }
  return { file, hash, size: stat.size };
}

function cleanCheckout(root, revision) {
  const tree = git(root, ["ls-tree", "-rz", "--format=%(objectmode) %(objectname) 0%x09%(path)", revision]);
  if (!tree.equals(git(root, ["ls-files", "--stage", "-z"]))) return false;
  if (git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).length) return false;
  const entries = tree.toString().split("\0").filter(Boolean).map(entry => readEntry(root, entry));
  if (!entries.length || entries.reduce((bytes, entry) => bytes + entry.size, 0) > MAX_OUTPUT_BYTES) return false;
  const input = entries.map(entry => `${entry.file}\n`).join("");
  const hashes = git(root, ["hash-object", "--no-filters", "--stdin-paths"], input).toString().trim().split("\n");
  return hashes.length === entries.length && hashes.every((hash, index) => hash === entries[index].hash);
}

function inspectRevision(root, revision, cli) {
  const snapshot = mkdtempSync(join(tmpdir(), "randseed-chess-regression-"));
  try {
    const archive = git(root, ["archive", "--format=tar", revision]);
    run(snapshot, "tar", ["--extract", "--file", "-"], archive);
    // These historical commits have an unresolved Room Observation target.
    const output = run(snapshot, process.execPath, [cli, "preflight", "--read-only", "--json"], undefined, 2);
    const report = JSON.parse(output);
    if (!validInspection(report)) {
      throw new Error("Unexpected preflight report.");
    }
    return report.fixes;
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

export function validInspection(report) {
  if (report?.scope !== "inspect" || report.revision !== null || !Array.isArray(report.checks)
      || !Array.isArray(report.fixes) || !report.fixes.every(fix => fix?.kind === "warning")) return false;
  const { checks } = report;
  if (!checks.every(check => ["PASS", "N/A", "UNVERIFIED"].includes(check?.status))) return false;
  const unresolved = checks.filter(check => check.status === "UNVERIFIED" || check.code === OBSERVATION_CHECK);
  return unresolved.length === 1 && unresolved[0].stage === "config"
    && unresolved[0].code === OBSERVATION_CHECK && unresolved[0].status === "UNVERIFIED"
    && checks.some(check => check.stage === "workflow" && check.code === "WORKFLOW_V19" && check.status === "PASS")
    && checks.some(check => check.stage === "config" && check.code === "CONFIG_VALID" && check.status === "PASS")
    && checks.some(check => check.stage === "quality" && check.group === "config"
      && check.code === "QUALITY_NOT_CONFIGURED" && check.status === "N/A");
}

function matchesWarning(fix, code, file, line) {
  return fix?.kind === "warning" && fix.code === code && fix.file === file && fix.line === line
    && typeof fix.reason === "string" && Boolean(fix.reason.trim())
    && typeof fix.action === "string" && Boolean(fix.action.trim());
}

function missingWarnings(fixes, expected) {
  return expected.filter(([code, file, line]) => !fixes.some(fix => matchesWarning(fix, code, file, line)))
    .map(([code, file, line]) => `Missing ${code} at ${file}${line === undefined ? "" : `:${line}`}`);
}

export function checkWarnings(revision, fixes) {
  const expected = EXPECTED.get(revision);
  if (!expected) return { status: 2, messages: ["Unsupported Chess revision."] };
  const messages = missingWarnings(fixes, expected);
  if (revision === UPDATED) {
    for (const code of RESOLVED) {
      if (fixes.some(fix => fix?.code === code)) messages.push(`Unexpected ${code} in the updated Chess snapshot.`);
    }
  }
  if (messages.length) return { status: 1, messages };
  return { status: 0, messages: [`Found all ${expected.length} expected Chess warnings. Gameplay remains unverified.`] };
}

export function checkChessPreflight(directory) {
  try {
    const root = realpathSync(directory);
    if (git(root, ["rev-parse", "--show-prefix"]).toString() !== "\n") throw new Error("Expected checkout root.");
    const revision = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).toString().trim();
    if (!EXPECTED.has(revision) || !cleanCheckout(root, revision)) {
      throw new Error("Unexpected checkout.");
    }
    const result = checkWarnings(revision, inspectRevision(root, revision, CLI));
    if (result.status === 0) result.messages.push(`Preflight exit 2 was expected for ${OBSERVATION_CHECK}.`);
    return result;
  } catch {
    return { status: 2, messages: [`Use a clean Chess checkout at ${ORIGINAL} or ${UPDATED} with Git, tar, and the local SDK CLI available.`] };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = process.argv.length === 3
    ? checkChessPreflight(process.argv[2])
    : { status: 2, messages: ["Usage: node scripts/check-chess-preflight.mjs /path/to/Chess"] };
  for (const message of result.messages) console.log(message);
  process.exitCode = result.status;
}
