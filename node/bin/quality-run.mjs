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
const RESULT = /^(pass|sample|failed|skip|empty|unloadable):(0|[1-9]\d{0,14})(?::(passed|missing|manifest|action))?\n$/;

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

function execute(root, path, capabilities, timeout, gameplay) {
  const scratch = mkdtempSync(join(root, ".randseed-scenario-"));
  try {
    const args = [WORKER, path, JSON.stringify(capabilities)];
    if (gameplay) args.push("gameplay");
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
      const [, outcome, count, match] = evidence;
      const assertions = Number(count);
      if (assertions > 0 || !["pass", "sample"].includes(outcome)) return { outcome, assertions, match };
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

export function runScenario(root, quality, id, report, timeout = SCENARIO_TIMEOUT_MS) {
  if (!quality?.scenarios.includes(id)) return;
  const file = `test/randseed/${id}.test.mjs`;
  if (!scenarioReady(root, quality, id)) {
    note(report, id, file, "changed", 0);
    return;
  }
  const gameplay = id === "clock" ? quality.gameplay : undefined;
  let evidence;
  try {
    evidence = execute(root, resolve(root, file), quality.capabilities, timeout, gameplay);
  } catch {
    evidence = { outcome: "incomplete", assertions: 0 };
  }
  note(report, id, file, evidence.outcome, evidence.assertions);
  if (gameplay) reportGameplay(report, gameplayOutcome(evidence));
}
