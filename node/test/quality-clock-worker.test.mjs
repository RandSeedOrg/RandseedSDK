import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectQuality } from "../bin/quality-plan.mjs";
import { runScenario } from "../bin/quality-run.mjs";
import { buildFindings } from "../bin/report-findings.mjs";

function clock(after = "assert.ok(true);", options = {}) {
  return `export default async ({ assert, authoritativeClock, guardV2, gameplay, skip }) => {
    const options = ${JSON.stringify(options)};
    const firstAtMs = Date.UTC(2032, 3, 15, 23);
    const action = "private_clock_action";
    const policy = { action, mode: "cooldown", firstAtMs, cooldownMs: 1000, countdown: true,
      ...(options.fallback && { fallback: options.fallback, hostVerified: true, replayable: true }),
    };
    let active = { private_grants: 0, next: null };
    let first;
    const accepted = await authoritativeClock.checkAction(policy, async step => {
      const before = step.kind === "replay" ? first : active;
      const sample = step.serverTimeMs ?? (options.fallback === "host" ? step.hostTimeMs : null) ?? null;
      const effect = sample !== null && (before.next === null || sample >= before.next);
      const after = effect ? { private_grants: before.private_grants + 1, next: sample + 1000 } : before;
      if (step.kind === "first") first = before;
      if (step.kind !== "replay") active = after;
      return { action, before, after, usedTimeMs: sample, nextEligibleAtMs: after.next,
        receipt: { actionId: options.bad && step.kind === "first" ? "private_wrong_id" : step.actionId,
          status: effect ? "applied" : "rejected" },
        ...(sample !== null && { countdownMs: after.next - sample }),
        ...(step.kind === "restored" && { restored: true }),
        ...(step.kind === "replay" && { replayed: true }),
      };
    });
    ${after}
  }`;
}

function run(t, source, { supported, capabilities = ["authoritativeClock"], id = "clock", gameplay } = {}) {
  const root = mkdtempSync(join(tmpdir(), "randseed-clock-worker-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  mkdirSync(join(root, "test", "randseed"), { recursive: true });
  writeFileSync(join(root, "test", "randseed", `${id}.test.mjs`), source);
  writeFileSync(join(root, "randseed.quality.json"), JSON.stringify({ version: 1, capabilities, scenarios: [id] }));
  const report = { checks: [], fixes: [] };
  const quality = inspectQuality(root, report);
  assert.ok(quality);
  quality.roomClockSupported = supported;
  quality.gameplay = gameplay;
  runScenario(root, quality, id, report);
  assert.doesNotMatch(JSON.stringify(report), /private_clock_action|private_grants|private_wrong_id/);
  return report;
}

function expectClock(report, status, suffix) {
  const check = report.checks.find(item => item.group === "authoritativeClock");
  assert.equal(check?.status, status);
  assert.equal(check.code, `QUALITY_AUTHORITATIVE_CLOCK_${suffix}`);
  if (status !== "PASS") {
    const fix = report.fixes.find(item => item.code === check.code);
    assert.equal(fix.file, "test/randseed/clock.test.mjs");
  }
}

test("authoritative clock evidence works independently and distinguishes staged support from fallback proof", t => {
  expectClock(run(t, clock("assert.ok(accepted);"), { supported: true }), "PASS", "PASSED");
  expectClock(run(t, clock("assert.ok(accepted);")), "UNVERIFIED", "HOST_UNVERIFIED");
  expectClock(run(t, clock("assert.ok(accepted);", { fallback: "host" })), "PASS", "PASSED");
});

test("the opt-in is confined to clock and a counted passing scenario", t => {
  const absent = "export default ({assert, authoritativeClock}) => assert.equal(authoritativeClock, undefined);";
  for (const options of [{ capabilities: [] }, { id: "cold-start" }]) {
    const report = run(t, absent, options);
    assert.equal(report.checks.at(-1).code, "QUALITY_SCENARIO_PASSED");
    assert.equal(report.checks.some(check => check.group === "authoritativeClock"), false);
  }
  const skip = "assert.ok(accepted); skip();";
  const sample = 'assert.ok(accepted); globalThis[Symbol.for("randseed.quality.sample-adapter")] = true;';
  for (const source of [clock(""), clock(skip), clock(sample), "export default ({assert}) => assert.ok(true);"]) {
    expectClock(run(t, source, { supported: true }), "UNVERIFIED", "UNVERIFIED");
  }
});

test("an ignored authoritative clock contradiction still fails when the scenario skips", t => {
  const report = run(t, clock("assert.ok(true); skip();", { bad: true }), { supported: true });
  expectClock(report, "FAIL", "MISMATCH");
  const finding = buildFindings(report).find(item => item.code === "QUALITY_AUTHORITATIVE_CLOCK_MISMATCH");
  assert.equal(finding?.category, "CODE_RISK");
  assert.equal(finding?.blocking, true);
});

test("clock, Guard and gameplay evidence keep their own outcomes", t => {
  const source = clock(`
    assert.ok(accepted && guardV2);
    assert.ok(gameplay.checkManifest({
      title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 4, tickRateHz: 5, persistentTable: true,
    }));
    assert.ok(gameplay.checkAction("steer", { action: "steer" }));
  `);
  const report = run(t, source, { supported: true, capabilities: ["authoritativeClock", "guardV2"],
    gameplay: { gameplayMode: "real-time" } });
  expectClock(report, "PASS", "PASSED");
  assert.ok(report.checks.some(check => check.code === "QUALITY_GUARD_V2_CASES_UNVERIFIED"));
  assert.ok(report.checks.some(check => check.code === "GAMEPLAY_LOCAL_MATCH"));
});
