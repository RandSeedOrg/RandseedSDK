#!/usr/bin/env node
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkFrontend, checkOpenRoomFrontend, checkPackage } from "./deploy-artifacts.mjs";
import { configFixes } from "./deploy-fixes.mjs";
import { CURRENT_WORKFLOW, inspectPlan, workflowProfile } from "./deploy-plan.mjs";
import { runBuild, withSnapshot } from "./deploy-run.mjs";
import { inspectGameplay, reportGameplay } from "./quality-gameplay.mjs";
import { adviseUnverifiedRoom } from "./quality-guidance.mjs";
import { inspectQuality, qualityCheck, scenarioReady } from "./quality-plan.mjs";
import { inspectRoom } from "./quality-room.mjs";
import { reportAuthoritativeClock, reportGuardCases, runScenario } from "./quality-run.mjs";
import { inspectSdk } from "./quality-sdk.mjs";
import { inspectSource } from "./quality-source.mjs";
import { buildFindings } from "./report-findings.mjs";
import { guidanceFor } from "./report-guidance.mjs";

const USAGE = "Usage: randseed preflight [--read-only | --build] [--json]";
const HELP = `${USAGE}
Run from the root of a trusted game. The default checks committed HEAD through
packaging in a temporary directory, executes the game's build scripts, and
checks the browser output for blocked shell escape patterns.
Build mode requires Linux, Node.js 22 or 24, Git, and a committed HEAD.
Match the build toolchain to your deployment workflow for parity.
Legacy v18 supports limited local checks and lower browser output limits.
Local checks also apply the browser-code size limit and scan CommonJS files.
For a workflow that supports Open Room, check final browser membership transport.
Both modes check local RoomClient options against targetObservationProtocol
(numeric 1 or 2) when declared in version 1 randseed.quality.json. With no
target declared, missing, incompatible or unresolved options for a detected
RoomClient leave Observation evidence unverified. Verify the host in Preview.
Both modes reject direct use of the retired @randseed/server-sdk registry
distribution before dependency installation, even without a quality plan.
See https://github.com/RandSeedOrg/RandseedSDK/blob/main/node/README.md#install-from-github
for a reviewed Git installation. Both modes also report advisory findings.
Commit randseed.quality.json with version 1, capabilities, and scenarios
to select local checks after packaging. Ordinary scenarios must export a default
function and use its supplied assert context. Payments uses a static descriptor.
Select room for a synthetic local Room probe of a compatible Node package
with built SDK validators. Select sdk to require pins matching the selected
npm v2 or v3 lock. Use trusted tests, synthetic data, and offline fixtures.
If randseed.gameplay.json is present, bind the clock scenario to the actual
manifest and action data. Read-only checks leave this local evidence unverified.
Selecting guardV2 requires room evidence for guardedHumanActionsVersion: 2
and a valid guarded action list from the staged manifest. Use counted clock
assertions and guardV2.checkCase for one representative state-based action.
Cover delays, stale state, and replay of an applied delivery. Use evidence.policy
to declare the action's validity window or idempotent effects. Cover same-tick
expiry for actions with a deadline. Verify target behavior separately.
Select authoritativeClock with the clock scenario for calendar or cooldown
actions. Use authoritativeClock.checkAction with controlled Room time, matching
receipts and state assertions. Select room to verify staged Room clock support,
or supply a verified replayable fallback in the local scenario.
Purchases require payments evidence when declared or discovered in production
source. The full payments scenario verifies real handlers with local doubles.
Review https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/payments.md.
Both modes require evidence when source links a declared guarded action to a
payload missing data.action, or a pending write wait to an authoritative read.
Verify the target host separately.
  --read-only  Inspect current files without installing dependencies or running game code.
  --build      Alias for the default build mode.
  --json       Print a single JSON report with findings linked to checks and fixes.
Exit 0 for verified local checks, 1 for a failed check, or 2 for missing evidence or invalid usage.
`;
const WORKFLOW_PATH = [".github", "workflows", "randseed-deploy.yml"];
const DEFAULT_FRONTEND_DIR = "dist";
const SCENARIO_COVERAGE = {
  persistence: ["cold-start", "multi-room"],
  guardV2: ["clock"],
  authoritativeClock: ["clock"],
  purchases: ["payments"],
  statistics: ["assets"],
};
const RECHECK = "If you make changes, commit them and run randseed preflight again on the trusted revision.";

function readWorkflow(root) {
  let path = root;
  for (const [index, segment] of WORKFLOW_PATH.entries()) {
    path = join(path, segment);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return { missing: true };
    const expected = index === WORKFLOW_PATH.length - 1 ? entry.isFile() : entry.isDirectory();
    if (!expected) return { unsafe: true };
  }

  return { contents: readFileSync(path, "utf8") };
}

function inspectWorkflow(root, checks) {
  const note = (status, code, message) => checks.push({ stage: "workflow", status, code, message });
  let workflow;
  try {
    workflow = readWorkflow(root);
  } catch {
    note("UNVERIFIED", "WORKFLOW_UNREADABLE", "Could not read the deployment workflow.");
    return { staticDir: DEFAULT_FRONTEND_DIR, profile: null };
  }

  if (workflow.unsafe) {
    note("FAIL", "WORKFLOW_PATH_INVALID", "Use a regular workflow file and directories without symbolic links.");
    return { staticDir: DEFAULT_FRONTEND_DIR, profile: null };
  }
  if (workflow.missing) {
    note("UNVERIFIED", "WORKFLOW_MISSING", "Add the RandSeed deployment workflow to verify the configured version.");
    return { staticDir: DEFAULT_FRONTEND_DIR, profile: null };
  }

  const profile = workflowProfile(workflow.contents);
  if (!profile) {
    note("UNVERIFIED", "WORKFLOW_VERSION_UNSUPPORTED", "The workflow version is missing, unsupported, or conflicts with its declared rules. Verify or update the workflow in Creator.");
    return { staticDir: DEFAULT_FRONTEND_DIR, profile: null };
  }

  const staticDir = /'frontend_build_dir=([^'\r\n]+)\\n'/.exec(workflow.contents)?.[1] ?? DEFAULT_FRONTEND_DIR;
  if (!/^[A-Za-z0-9_./-]{1,256}$/.test(staticDir) || staticDir.startsWith("/") || staticDir.includes("..")) {
    note("FAIL", "WORKFLOW_FRONTEND_DIR_INVALID", "Use a safe relative frontend output directory in the deployment workflow.");
    return { staticDir: DEFAULT_FRONTEND_DIR, profile: null };
  }

  if (profile === CURRENT_WORKFLOW) {
    note("PASS", "WORKFLOW_V19", "Found the RandSeed workflow v19 header.");
  } else {
    note("UNVERIFIED", "WORKFLOW_V18_LEGACY", "Workflow v18 supports limited local checks. Update the deployment workflow in Creator for current deployment compatibility.");
  }
  return { staticDir, profile };
}

function parseArgs(args) {
  const [command, ...options] = args;
  if (command !== "preflight" || new Set(options).size !== options.length) return null;
  if (options.some(option => !["--read-only", "--build", "--json"].includes(option))) return null;
  if (options.includes("--read-only") && options.includes("--build")) return null;
  return { scope: options.includes("--read-only") ? "inspect" : "build", json: options.includes("--json") };
}

function exitCode(checks) {
  if (checks.some(check => check.status === "FAIL")) return 1;
  return checks.some(check => check.status === "UNVERIFIED") ? 2 : 0;
}

function printFix(fix, showAction = true) {
  const { kind, code, file, line, field, current, required, suggested, reason, action } = fix;
  const path = line === undefined ? file : file + ":" + line;
  const location = field ? `${path} ${field}` : path;
  console.log(`${kind === "error" ? "FIX" : "WARNING"} ${location} (${code})`);
  console.log(`  ${reason}`);
  if (current !== undefined) console.log(`  Current value ${current}`);
  if (required !== undefined) console.log(`  Required value ${required}`);
  if (suggested !== undefined) console.log(`  Suggested value ${suggested}`);
  if (showAction) console.log(`  ${action}`);
}

function printFinding(finding, fixes, handledFixes) {
  const { category, code, priority, blocking, file, line, groups, repairSteps, verification } = finding;
  const path = file ? ` ${file}${line === undefined ? "" : ":" + line}` : "";
  console.log(`${category} ${priority} (${blocking ? "blocking" : "advisory"}) ${code}${path}`);
  const groupedScenarios = category === "READ_ONLY_SKIPPED" && groups?.length > 1;
  const skippedFiles = new Set();
  const shownActions = new Set();
  if (groups?.length) console.log(`  Scenario groups ${groups.join(", ")}`);
  for (const index of finding.fixIndexes) {
    if (handledFixes.has(index)) continue;
    handledFixes.add(index);
    const fix = fixes[index];
    if (groupedScenarios) {
      skippedFiles.add(fix.file);
      continue;
    }
    printFix(fix, !shownActions.has(fix.action));
    shownActions.add(fix.action);
  }
  if (skippedFiles.size) console.log(`  Scenario files ${[...skippedFiles].join(", ")}`);
  for (const step of repairSteps) {
    if (!shownActions.has(step)) console.log(`  Repair ${step}`);
  }
  if (verification.scenarios.length) console.log(`  Verify scenarios ${verification.scenarios.join(", ")}`);
  for (const tool of verification.tools) console.log(`  Tool ${tool}`);
  for (const criterion of verification.acceptanceCriteria) console.log(`  Expect ${criterion}`);
  if (verification.command) console.log(`  Run in trusted checkout ${verification.command}`);
}

function printReport(report, json) {
  const findings = buildFindings(report).map(item => ({ ...item, ...guidanceFor(item, report) }));
  if (json) {
    const fixes = report.fixes.map((fix, index) => index === report.fixes.length - 1
      ? { ...fix, action: `${fix.action} ${RECHECK}` }
      : fix);
    console.log(JSON.stringify({ ...report, fixes, findings }));
    return;
  }

  const revision = report.revision ? ` at ${report.revision}` : "";
  console.log(`RandSeed preflight (${report.scope})${revision}`);
  for (const { stage, group, status, code, message } of report.checks) {
    const diagnostic = status === "FAIL" || status === "UNVERIFIED"
      || code === "ROOM_MEMBERSHIP_TRANSPORT_READY" || code === "ROOM_OBSERVATION_TARGET_MATCH"
      ? ` (${code})` : "";
    console.log(`${status} ${stage}${group ? `/${group}` : ""}${diagnostic} — ${message}`);
  }
  const handledFixes = new Set();
  for (const finding of findings) printFinding(finding, report.fixes, handledFixes);
  report.fixes.forEach((fix, index) => {
    if (!handledFixes.has(index)) printFix(fix);
  });
  if (report.fixes.length) console.log(RECHECK);
}

function inspectCoverage(quality, report) {
  if (!quality) return;
  for (const [capability, scenarios] of Object.entries(SCENARIO_COVERAGE)) {
    if (!quality.capabilities.includes(capability) || scenarios.some(id => quality.scenarios.includes(id))) continue;
    qualityCheck(report, capability, "UNVERIFIED", "QUALITY_COVERAGE_MISSING",
      "No matching scenario was selected for this declared capability.",
      `Select ${scenarios.join(" or ")} in randseed.quality.json and add assertions for ${capability}.`);
  }
}

function inspectGame(root, report) {
  const { staticDir, profile } = inspectWorkflow(root, report.checks);
  const plan = inspectPlan(root, report.checks, staticDir, profile);
  const quality = inspectQuality(root, report);
  const gameplay = inspectGameplay(root, report);
  if (quality && gameplay) quality.gameplay = gameplay;
  inspectSource(root, plan, report, quality?.targetObservationProtocol, { gameplay, quality });
  inspectSdk(root, plan, quality, report);
  inspectCoverage(quality, report);
  return { plan, quality, gameplay, profile };
}

function recordSkipped(checks, stages, message) {
  for (const stage of stages) {
    if (!checks.some(check => check.stage === stage)) {
      checks.push({
        stage, status: "UNVERIFIED", code: "PREREQUISITE_UNAVAILABLE", message: `Skipped. ${message}`,
      });
    }
  }
}

function needsOpenRoomCheck(plan) {
  return plan?.backend?.allocationPolicy === "open";
}

function buildArtifacts(root, plan, profile, { checks, fixes }) {
  if (!plan || checks.some(check => check.status === "FAIL")) {
    recordSkipped(checks, ["install", "frontend", "backend", "package"], "Resolve the preflight configuration checks first.");
    return;
  }

  if (!runBuild(root, plan, checks, "frontend", fixes) || !checkFrontend(root, plan, checks, fixes, profile?.browserLimits)) {
    recordSkipped(checks, ["frontend", "backend", "package"], "Resolve the dependency or frontend checks first.");
    return;
  }

  const frontendArtifactIndex = checks.length - 1;
  if (!runBuild(root, plan, checks, "backend")) {
    recordSkipped(checks, ["package"], "Resolve the backend build check first.");
    return;
  }

  if (checks.at(-1).stage === "backend") {
    // A backend build can change the browser output that v19 validates.
    checks.splice(frontendArtifactIndex, 1);
    if (!checkFrontend(root, plan, checks, fixes, profile?.browserLimits)) {
      recordSkipped(checks, ["package"], "Resolve the final browser artifact checks first.");
      return;
    }
  }

  if (needsOpenRoomCheck(plan)) checkOpenRoomFrontend(root, plan, checks, fixes);
  checkPackage(root, plan, checks);
}

function finishQuality(root, quality, report) {
  if (!quality) return;
  const packaged = report.scope === "build" && report.checks.some(check =>
    check.stage === "package" && (check.status === "PASS" || check.code === "PACKAGE_STATIC_GAME"));
  for (const id of quality.scenarios) {
    if (report.checks.some(check => check.stage === "quality" && check.group === id)) continue;
    if (packaged) {
      runScenario(root, quality, id, report);
    } else if (!scenarioReady(root, quality, id)) {
      qualityCheck(report, id, "UNVERIFIED", "QUALITY_SCENARIO_CHANGED", "The selected scenario file changed after inspection.",
        "Keep the committed scenario file unchanged throughout preflight.");
    } else {
      const action = report.scope === "inspect"
        ? "Run randseed preflight on trusted committed HEAD to execute this scenario."
        : "Resolve the build and package prerequisites before running this scenario.";
      qualityCheck(report, id, "UNVERIFIED", "QUALITY_SCENARIO_NOT_RUN", "The selected scenario has not run.", action);
    }
  }
  if (quality.capabilities.includes("guardV2")
      && !report.checks.some(check => check.code.startsWith("QUALITY_GUARD_V2_CASES_"))) {
    reportGuardCases(report);
  }
  if (quality.capabilities.includes("authoritativeClock")
      && !report.checks.some(check => check.code.startsWith("QUALITY_AUTHORITATIVE_CLOCK_"))) {
    reportAuthoritativeClock(report);
  }
}

function finishGameplay(gameplay, report) {
  if (gameplay && !report.checks.some(check => check.stage === "quality" && check.group === "gameplay")) {
    reportGameplay(report, "missing");
  }
}

function inspectAndBuild(root, report) {
  const { plan, quality, gameplay, profile } = inspectGame(root, report);
  const mixedLocks = configFixes(root, plan, []).find(fix => fix.code === "MIXED_LOCKFILES");
  buildArtifacts(root, plan, profile, report);
  // An npm fallback may generate a lockfile in the disposable build directory.
  report.fixes.push(...configFixes(root, plan, report.checks, report.fixes)
    .filter(fix => fix.code !== "MIXED_LOCKFILES"));
  if (mixedLocks) report.fixes.push(mixedLocks);
  inspectRoom(root, plan, quality, report);
  finishQuality(root, quality, report);
  finishGameplay(gameplay, report);
  adviseUnverifiedRoom(plan, report);
}

function buildSnapshot(root, report) {
  try {
    withSnapshot(root, report, snapshot => inspectAndBuild(snapshot, report));
  } catch {
    report.checks.push({
      stage: "config",
      status: "UNVERIFIED",
      code: "BUILD_SNAPSHOT_UNAVAILABLE",
      message: "Could not complete or clean up the temporary build workspace.",
    });
  }
  if (!report.checks.some(check => check.stage === "workflow")) {
    recordSkipped(report.checks, ["workflow", "install", "frontend", "backend", "package"], "A committed game snapshot is required.");
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help" || args.length === 2 && args[0] === "preflight" && args[1] === "--help") {
    process.stdout.write(HELP);
    return 0;
  }

  const options = parseArgs(args);
  if (!options) {
    console.error(USAGE);
    return 2;
  }

  const report = { scope: options.scope, revision: null, checks: [], fixes: [] };
  const root = process.cwd();
  if (options.scope === "build") buildSnapshot(root, report);
  else {
    const { plan, quality, gameplay } = inspectGame(root, report);
    report.fixes.push(...configFixes(root, plan, report.checks, report.fixes));
    if (needsOpenRoomCheck(plan)) {
      report.fixes.push({ kind: "warning", code: "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED",
        file: "randseed.fullstack.json", reason: "Open Room browser transport needs a production artifact.",
        action: "Run randseed preflight on trusted committed HEAD to build and check the final browser modules." });
    }
    inspectRoom(root, plan, quality, report);
    finishQuality(root, quality, report);
    finishGameplay(gameplay, report);
    adviseUnverifiedRoom(plan, report);
  }
  printReport(report, options.json);
  return exitCode(report.checks);
}

process.exitCode = main(process.argv.slice(2));
