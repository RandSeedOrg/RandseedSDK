import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectQuality } from "../bin/quality-plan.mjs";
import { runScenario } from "../bin/quality-run.mjs";

const action = "synthetic_private_action";

function clock(extra = "assert.ok(true);") {
  return `export default ({ assert, guardV2, skip, gameplay }) => {
    const data = { action: ${JSON.stringify(action)}, actionGuard: "private-guard" };
    const first = { counter: 0 }, applied = { counter: 1 };
    const observation = (actionId, status, after) => ({
      data, originalGuard: data.actionGuard, actionId, before: first, after, receipt: { actionId, status },
    });
    for (const delayMs of [100, 500, 1000, 1500]) {
      guardV2.checkCase("delayed", { ...observation("move-" + delayMs, "applied", applied), delayMs });
    }
    guardV2.checkCase("expired", { ...observation("expired", "rejected", first), deadlineMs: 50, processedAtMs: 50 });
    guardV2.checkCase("stale", { ...observation("stale", "rejected", first), currentGuard: "next" });
    guardV2.checkCase("duplicate", { ...observation("move-100", "applied", applied), before: applied });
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
