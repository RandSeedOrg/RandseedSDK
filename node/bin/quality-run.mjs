import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reportGameplay } from "./quality-gameplay.mjs";
import { scenarioReview } from "./quality-guidance.mjs";
import { qualityCheck, scenarioReady } from "./quality-plan.mjs";

const WORKER = fileURLToPath(new URL("./quality-worker.mjs", import.meta.url));
const SCENARIO_TIMEOUT_MS = 15_000;
const MAX_RESULT_BYTES = 1024;
const RESULT = /^(pass|sample|failed|skip|empty|unloadable):(0|[1-9]\d{0,14})(?::(passed|missing|manifest|action))?(?::guard=(?:(missing|mismatch)|passed:([a-z0-9_]{1,64})))?\n$/;
const CLOCK_FILE = "test/randseed/clock.test.mjs";
const GUARD_RESULTS = {
  passed: ["PASS", "QUALITY_GUARD_V2_CASES_PASSED",
    "Counted local clock assertions and Guard v2 observations matched a served action. Target host UNVERIFIED."],
  missing: ["UNVERIFIED", "QUALITY_GUARD_V2_CASES_UNVERIFIED",
    "Complete Guard v2 clock evidence for an action in the served manifest is unavailable.",
    "Run default preflight with room and clock selected. Use guardV2.checkCase for one served state-based action. Cover 100, 500, 1000, and 1500 ms delays, stale state, and replay of an applied delivery. " +
    "Include matching receipts and before and after state projections. Use one evidence.policy for all cases when declaring a validity window or idempotent effects. " +
    "Cover same-tick expiry unless policy.validForMs is null. Add a 0 ms case for a window of 100 ms or less."],
  mismatch: ["FAIL", "QUALITY_GUARD_V2_CASES_MISMATCH",
    "Guard v2 clock evidence contradicts the expected outcomes or the served guarded action list.",
    "Use guardV2.checkCase with a guarded action from the served manifest. Compare the original intent, matching terminal receipt, and before and after state projections. " +
    "Require rejection without extra effects once the declared window expires. Declare policy.idempotent only when a successful action may leave the projection unchanged."],
};

const OUTCOMES = {
  sample: ["UNVERIFIED", "QUALITY_SCENARIO_SAMPLE_ONLY", "The assertions used the supplied synthetic game model.",
    "Bind this scenario to your game's implementation, use local doubles for external services, and rerun preflight."],
  failed: ["FAIL", "QUALITY_SCENARIO_FAILED", "The local scenario threw or failed an assertion.",
    "Reproduce the failed assertion with synthetic inputs and fix the game behavior it exercises."],
  skip: ["UNVERIFIED", "QUALITY_SCENARIO_SKIPPED", "The local scenario called skip().",
    "Supply synthetic fixtures for the required behavior and exercise it without skipping."],
  empty: ["UNVERIFIED", "QUALITY_SCENARIO_NO_ASSERTIONS", "The local scenario completed without a counted assertion.",
    "Check the game outcome with the supplied assert.ok, assert.equal, or assert.deepEqual."],
  unloadable: ["UNVERIFIED", "QUALITY_SCENARIO_UNLOADABLE", "The local scenario could not load or has no default function.",
    "Commit a loadable module with a default scenario function and its local fixture dependencies."],
  timeout: ["UNVERIFIED", "QUALITY_SCENARIO_TIMEOUT", "The local scenario exceeded its time limit.",
    "Bound the scenario work and close timers and local test resources before returning."],
  incomplete: ["UNVERIFIED", "QUALITY_SCENARIO_INCOMPLETE", "The local scenario exited without a complete result.",
    "Await and finish the scenario in the default function, then let its process exit normally."],
  changed: ["UNVERIFIED", "QUALITY_SCENARIO_CHANGED", "The selected scenario file changed after inspection.",
    "Keep the committed scenario file unchanged throughout preflight."],
};

function stopProcessGroup(pid) {
  if (!pid) return;
  try {
    // The build entry point runs on Linux. Stop children still in the scenario process group.
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function execute(root, path, capabilities, timeout, gameplay, guardV2) {
  const scratch = mkdtempSync(join(root, ".randseed-scenario-"));
  try {
    const args = [WORKER, path, JSON.stringify(capabilities), gameplay ? "gameplay" : "", guardV2 ? "guardV2" : ""];
    const result = spawnSync(process.execPath, args, {
      cwd: root, env: { HOME: scratch, TMPDIR: scratch, CI: "true", RANDSEED_GAME_ID: "local-game" },
      encoding: "utf8", timeout, maxBuffer: MAX_RESULT_BYTES, killSignal: "SIGKILL",
      input: gameplay ? JSON.stringify(gameplay) : undefined,
      detached: true, stdio: [gameplay ? "pipe" : "ignore", "ignore", "ignore", "pipe"],
    });
    stopProcessGroup(result.pid);
    if (result.error?.code === "ETIMEDOUT") return { outcome: "timeout", assertions: 0 };
    const evidence = RESULT.exec(result.output?.[3] ?? "");
    if (!result.error && result.status === 0 && evidence) {
      const [, outcome, count, match, guard, action] = evidence;
      const assertions = Number(count);
      if (assertions > 0 || !["pass", "sample"].includes(outcome)) return { outcome, assertions, match, guard, action };
    }
    return { outcome: "incomplete", assertions: 0 };
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

function note(report, id, file, outcome, assertions) {
  const result = outcome === "pass"
    ? ["PASS", "QUALITY_SCENARIO_PASSED", `The local scenario passed ${assertions} assertion(s).`]
    : OUTCOMES[outcome];
  qualityCheck(report, id, ...result);
  if (outcome === "failed" && scenarioReview(id)) report.fixes.at(-1).action += ` ${scenarioReview(id)}`;
  Object.assign(report.checks.at(-1), { file, assertions });
}

function gameplayOutcome({ match, outcome }) {
  if (match === "action" || match === "manifest") return match;
  return match === "passed" && outcome === "pass" ? "passed" : "missing";
}

function guardOutcome({ guard, action, outcome }, actions) {
  if (guard === "mismatch") return "mismatch";
  if (!action || outcome !== "pass" || !actions) return "missing";
  return actions.includes(action) ? "passed" : "mismatch";
}

export function reportGuardCases(report, outcome = "missing") {
  const [status, code, message, action] = GUARD_RESULTS[outcome];
  qualityCheck(report, "guardV2", status, code, message, action);
  report.checks.at(-1).file = CLOCK_FILE;
  if (action) report.fixes.at(-1).file = CLOCK_FILE;
}

export function runScenario(root, quality, id, report, timeout = SCENARIO_TIMEOUT_MS) {
  if (!quality?.scenarios.includes(id)) return;
  const file = `test/randseed/${id}.test.mjs`;
  const guardV2 = id === "clock" && quality.capabilities.includes("guardV2");
  if (!scenarioReady(root, quality, id)) {
    if (guardV2) reportGuardCases(report);
    note(report, id, file, "changed", 0);
    return;
  }
  const gameplay = id === "clock" ? quality.gameplay : undefined;
  let evidence;
  try {
    evidence = execute(root, resolve(root, file), quality.capabilities, timeout, gameplay, guardV2);
  } catch {
    evidence = { outcome: "incomplete", assertions: 0 };
  }
  if (guardV2) reportGuardCases(report, guardOutcome(evidence, quality.guardV2Actions));
  note(report, id, file, evidence.outcome, evidence.assertions);
  if (gameplay) reportGameplay(report, gameplayOutcome(evidence));
}
