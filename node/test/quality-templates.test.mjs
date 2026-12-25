import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGuardV2Evidence } from "../bin/quality-guard-v2.mjs";
import { inspectQuality } from "../bin/quality-plan.mjs";
import { runScenario } from "../bin/quality-run.mjs";

const example = fileURLToPath(new URL("../../protocol/quality", import.meta.url));
const mutations = [
  ["cold-start", "latest.units + delta", "balance.units + delta"],
  ["cold-start", "if (!intents.length) return;", "if (!intents.length) { busy = true; return; }", "empty-lock"],
  ["cold-start", "// Keep the intent available for recovery after a transient failure.",
    "await acknowledge(result.matchId);", "pending settlement"],
  ["cold-start", "await writeResultOnce(result.matchId, result);", "await writeResultOnce(Symbol(), result);",
    "unstable settlement key"],
  ["multi-room", "token !== epoch || locked", "locked"],
  ["multi-room", 'current.transport = "connected";', 'if (!current.frame) return;\n      current.transport = "connected";',
    "connection event order"],
  ["multi-room", 'current.transport === "closed" && frame.phase !== "ended"', 'current.transport === "closed"',
    "final snapshot"],
  ["slow-io", "if (players.get(player) === membership) membership.history = history;",
    "if (players.has(player)) players.get(player).history = history;"],
  ["clock", "if (ctx.serverTimeMs >= deadlineMs) phase = \"expired\";", "if (ctx.serverTimeMs > deadlineMs) phase = \"expired\";"],
  ["clock", "previousServerMs = serverTimeMs;", "previousServerMs = serverTimeMs ?? previousServerMs;",
    "clock double-count after a missing sample"],
  ["clock", "cached?.revision !== revision", "!cached", "stale clock projection"],
  ["assets", "event.eventId", "event.requestId", "delivery identity"],
  ["assets", "for (const record of result.records)", "if (cursor) return [...records.values()];\n    for (const record of result.records)", "pagination"],
  ["assets", "return { ...incoming, ...earlier };", "return { ...earlier, ...incoming };", "archive precedence"],
  ["version-build", "session.room !== currentRoom || session.runtime !== currentRuntime", "session.room !== currentRoom"],
  ["version-build", "return open({ ...binding, scope: await refreshScope() });",
    "return openWithScopeRefresh({ ...binding, scope: await refreshScope() }, open, refreshScope);", "unbounded scope retry"],
];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-quality-example-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["adapter.mjs", "kit.mjs", "randseed.quality.json", "test"]) {
    cpSync(join(example, name), join(root, name), { recursive: true });
  }
  const report = { checks: [], fixes: [] };
  const quality = inspectQuality(root, report);
  assert.ok(quality, "The checked-in sample must be a valid version 1 plan");
  assert.equal(report.checks[0].status, "PASS");
  return { root, report, quality };
}

test("six synthetic scenario successes are reported as sample-only by the preflight runner", t => {
  const { root, quality, report } = fixture(t);
  assert.deepEqual(new Set(quality.scenarios), new Set(mutations.map(([id]) => id)));
  for (const id of quality.scenarios) {
    runScenario(root, quality, id, report);
    const check = report.checks.at(-1);
    assert.equal(check.code, "QUALITY_SCENARIO_SAMPLE_ONLY", id);
    assert.equal(check.status, "UNVERIFIED", id);
    assert.ok(check.assertions >= 3, id);
  }
});

test("clock and projection assertions run without the Guard v2 capability", t => {
  const { root, quality, report } = fixture(t);
  quality.capabilities = quality.capabilities.filter(capability => capability !== "guardV2");
  runScenario(root, quality, "clock", report);
  const check = report.checks.at(-1);
  assert.equal(check.code, "QUALITY_SCENARIO_SAMPLE_ONLY");
  assert.equal(check.assertions, 7);
});

test("the clock demonstration captures valid and expired Guard v2 deliveries as local sample evidence", async t => {
  const { root, report, quality } = fixture(t);
  const { default: clock } = await import(pathToFileURL(join(root, "test/randseed/clock.test.mjs")).href);
  const collector = createGuardV2Evidence();
  const delays = [];
  await clock({
    assert, capabilities: quality.capabilities,
    guardV2: {
      checkCase(kind, sample) {
        if (kind === "delayed") delays.push([sample.delayMs, sample.receipt.status]);
        return collector.api.checkCase(kind, sample);
      },
    },
  });
  assert.deepEqual(delays, [[100, "applied"], [500, "applied"], [1000, "rejected"], [1500, "rejected"]]);
  assert.deepEqual(collector.result(), { status: "passed", action: "confirm_move" });
  quality.guardV2Actions = ["confirm_move"];
  runScenario(root, quality, "clock", report);
  assert.equal(report.checks.at(-1).code, "QUALITY_SCENARIO_SAMPLE_ONLY");
  assert.equal(report.checks.at(-1).assertions, 33);
  const guard = report.checks.find(check => check.code.startsWith("QUALITY_GUARD_V2_CASES_"));
  assert.equal(guard?.code, "QUALITY_GUARD_V2_CASES_UNVERIFIED");
});

for (const [id, before, after, variant] of mutations) {
  test(`the ${id} scenario detects a broken ${variant ?? "game adapter"}`, t => {
    const { root, quality, report } = fixture(t);
    const path = join(root, "adapter.mjs");
    const source = readFileSync(path, "utf8");
    assert.ok(source.includes(before), "The fault must change the copied model");
    const altered = variant === "empty-lock"
      ? source.replace("    try {\n      " + before, "    " + after + "\n    try {")
      : source.replaceAll(before, after);
    assert.notEqual(altered, source);
    writeFileSync(path, altered);
    runScenario(root, quality, id, report);
    const check = report.checks.at(-1);
    assert.equal(check.code, "QUALITY_SCENARIO_FAILED");
    assert.equal(check.status, "FAIL");
    assert.ok(check.assertions > 0, "The broken game must reach scenario assertions");
  });
}
