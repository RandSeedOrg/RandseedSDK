import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectQuality } from "../bin/quality-plan.mjs";
import { runScenario } from "../bin/quality-run.mjs";

const action = "synthetic_private_action";

function clock(extra = "assert.ok(true);", { policy, lateStatus = "rejected" } = {}) {
  return `export default ({ assert, guardV2, skip, gameplay }) => {
    const data = { action: ${JSON.stringify(action)}, actionGuard: "private-guard" };
    const policy = ${JSON.stringify(policy)};
    const validForMs = policy?.validForMs;
    const first = { counter: 0 }, applied = { counter: policy?.idempotent ? 0 : 1 };
    const observation = (actionId, status, after) => ({
      policy, data, originalGuard: data.actionGuard, actionId, before: first, after, receipt: { actionId, status },
    });
    const delays = [100, 500, 1000, 1500];
    if (typeof validForMs === "number" && validForMs <= 100) delays.unshift(0);
    for (const delayMs of delays) {
      const expired = typeof validForMs === "number" && delayMs >= validForMs;
      const status = expired ? ${JSON.stringify(lateStatus)} : "applied";
      guardV2.checkCase("delayed", { ...observation("move-" + delayMs, status, expired ? first : applied), delayMs });
    }
    if (validForMs !== null) {
      const deadlineMs = validForMs ?? 2000;
      guardV2.checkCase("expired", { ...observation("expired", "rejected", first), deadlineMs, processedAtMs: deadlineMs });
    }
    guardV2.checkCase("stale", { ...observation("stale", "rejected", first), currentGuard: "next" });
    guardV2.checkCase("duplicate", { ...observation("move-" + delays[0], "applied", applied), before: applied });
    ${extra}
  }`;
}

function run(t, source, options = {}) {
  const root = mkdtempSync(join(tmpdir(), "randseed-guard-clock-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const { id = "clock", capabilities = ["guardV2"], actions, gameplay } = options;
  mkdirSync(join(root, "test", "randseed"), { recursive: true });
  writeFileSync(join(root, "test", "randseed", `${id}.test.mjs`), source);
  writeFileSync(join(root, "randseed.quality.json"), JSON.stringify({ version: 1, capabilities, scenarios: [id] }));
  const report = { checks: [], fixes: [] };
  const quality = inspectQuality(root, report);
  quality.guardV2Actions = actions;
  quality.gameplay = gameplay;
  runScenario(root, quality, id, report);
  assert.doesNotMatch(JSON.stringify(report), /synthetic_private_action|private-guard|move-100|counter/);
  return report;
}

function expectGuard(report, code, status) {
  const check = report.checks.find(item => item.group === "guardV2");
  assert.equal(check.code, `QUALITY_GUARD_V2_CASES_${code}`);
  assert.equal(check.status, status);
  assert.equal(check.file, "test/randseed/clock.test.mjs");
  if (status !== "PASS") {
    const fix = report.fixes.find(item => item.code === check.code);
    assert.equal(fix.file, check.file);
    assert.match(fix.action, /guardV2\.checkCase/);
    return fix.action;
  }
}

test("a passing counted clock binds complete Guard v2 observations to a served action", t => {
  expectGuard(run(t, clock(), { actions: [action] }), "PASSED", "PASS");
  expectGuard(run(t, clock()), "UNVERIFIED", "UNVERIFIED");
  expectGuard(run(t, clock(), { actions: ["another_action"] }), "MISMATCH", "FAIL");
});

test("Guard v2 clock evidence requires both case coverage and a passing counted scenario", t => {
  const actions = [action];
  const oldClock = "export default ({assert}) => assert.ok(true);";
  for (const incomplete of [oldClock, clock(""), clock("assert.ok(true); skip();"),
    clock('assert.ok(true); globalThis[Symbol.for("randseed.quality.sample-adapter")] = true;')]) {
    expectGuard(run(t, incomplete, { actions }), "UNVERIFIED", "UNVERIFIED");
  }
  const ignored = clock('guardV2.checkCase("stale", observation("stale", "applied", applied)); assert.ok(true); skip();');
  expectGuard(run(t, ignored, { actions }), "MISMATCH", "FAIL");
});

test("only the opted-in clock receives the Guard v2 callback", t => {
  const source = "export default ({assert, guardV2}) => assert.equal(guardV2, undefined);";
  for (const options of [{ capabilities: [] }, { id: "cold-start" }]) {
    const report = run(t, source, options);
    assert.equal(report.checks.at(-1).code, "QUALITY_SCENARIO_PASSED");
    assert.equal(report.checks.some(check => check.group === "guardV2"), false);
  }
});

test("Guard and gameplay evidence share the clock without sharing results", t => {
  const gameplay = { gameplayMode: "state-based", actions: [action] };
  const source = clock(`
    assert.ok(gameplay.checkManifest({
      title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 4, tickRateHz: 5, persistentTable: true,
      guardedHumanActionsVersion: 2, guardedHumanActions: [data.action],
    }));
    assert.ok(gameplay.checkAction(data.action, data, data.actionGuard));
  `);
  const report = run(t, source, { actions: [action], gameplay });
  expectGuard(report, "PASSED", "PASS");
  assert.ok(report.checks.some(check => check.code === "GAMEPLAY_LOCAL_MATCH" && check.status === "PASS"));
});

const RUNTIME_MANIFEST = { title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 4,
  tickRateHz: 5, persistentTable: true };
const realTimeAction = "steer_fixture";

test("a hybrid clock binds only its state-based action to adaptive Guard evidence", t => {
  const gameplay = { gameplayMode: "hybrid", actions: { "state-based": [action], "real-time": [realTimeAction] } };
  const manifest = { ...RUNTIME_MANIFEST, guardedHumanActionsVersion: 2, guardedHumanActions: [action] };
  const source = clock(`
    assert.ok(gameplay.checkManifest(${JSON.stringify(manifest)}));
    assert.ok(gameplay.checkAction(data.action, data, data.actionGuard));
    assert.ok(gameplay.checkAction("${realTimeAction}", { action: "${realTimeAction}" }));
  `, { policy: { validForMs: 800 } });
  const report = run(t, source, { actions: [action], gameplay });
  expectGuard(report, "PASSED", "PASS");
  assert.ok(report.checks.some(check => check.code === "GAMEPLAY_LOCAL_MATCH" && check.status === "PASS"));

  const mismatch = run(t, source, { actions: [realTimeAction], gameplay });
  expectGuard(mismatch, "MISMATCH", "FAIL");
  assert.ok(mismatch.checks.some(check => check.code === "GAMEPLAY_LOCAL_MATCH" && check.status === "PASS"));
});

test("the real-time gameplay profile can run clock without opting into Guard v2", t => {
  const source = `export default ({ assert, guardV2, gameplay }) => {
    assert.equal(guardV2, undefined);
    assert.ok(gameplay.checkManifest(${JSON.stringify(RUNTIME_MANIFEST)}));
    assert.ok(gameplay.checkAction("${realTimeAction}", { action: "${realTimeAction}" }));
  }`;
  const report = run(t, source, { gameplay: { gameplayMode: "real-time" }, capabilities: [] });
  assert.ok(!report.checks.some(check => check.group === "guardV2"));
  assert.ok(report.checks.some(check => check.code === "GAMEPLAY_LOCAL_MATCH" && check.status === "PASS"));
});

test("worker results and repair messages preserve adaptive scope", t => {
  const actions = [action];
  expectGuard(run(t, clock(undefined, { policy: { validForMs: null, idempotent: true } }), { actions }), "PASSED", "PASS");
  const missing = run(t, "export default ({assert}) => assert.ok(true);", { actions });
  const missingRepair = expectGuard(missing, "UNVERIFIED", "UNVERIFIED");
  assert.match(missingRepair, /same-tick expiry unless policy\.validForMs is null/);
  assert.match(missingRepair, /0 ms case for a window of 100 ms or less/);

  const source = clock(undefined, { policy: { validForMs: 800 }, lateStatus: "applied" });
  const mismatchRepair = expectGuard(run(t, source, { actions }), "MISMATCH", "FAIL");
  assert.match(mismatchRepair, /receipt, and before and after state projections/);
  assert.match(mismatchRepair, /policy\.idempotent/);
});
