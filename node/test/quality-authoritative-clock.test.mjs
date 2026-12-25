import assert from "node:assert/strict";
import test from "node:test";
import { createAuthoritativeClockEvidence } from "../bin/quality-authoritative-clock.mjs";

const firstAtMs = Date.UTC(2031, 5, 12, 23, 30);
const calendar = {
  action: "claim_daily", mode: "calendar", countdown: true, firstAtMs,
  boundaryMs: Date.UTC(2031, 5, 13), nextBoundaryMs: Date.UTC(2031, 5, 14),
};
const cooldown = { action: "collect", mode: "cooldown", countdown: false, firstAtMs, cooldownMs: 1500 };

function fixture(policy, change) {
  const boundary = policy.boundaryMs ?? firstAtMs + policy.cooldownMs;
  const nextBoundary = policy.nextBoundaryMs ?? boundary + policy.cooldownMs;
  let active = { grants: 0, next: null };
  let beforeFirst;
  const trace = [];
  async function driver(step) {
    trace.push(step);
    const before = structuredClone(step.kind === "replay" ? beforeFirst : active);
    const fallback = policy.fallback === "host" ? step.hostTimeMs : policy.fallback === "input" ? step.inputTimestamp : null;
    const usedTimeMs = step.serverTimeMs ?? fallback ?? null;
    const applied = usedTimeMs !== null && (before.next === null || usedTimeMs >= before.next);
    const after = applied ? { grants: before.grants + 1, next: usedTimeMs < boundary ? boundary : nextBoundary } : before;
    if (step.kind === "first") beforeFirst = before;
    if (step.kind !== "replay") active = structuredClone(after);
    const value = {
      action: step.action, receipt: { actionId: step.actionId, status: applied ? "applied" : "rejected" },
      usedTimeMs, nextEligibleAtMs: after.next, before, after, expectedAfter: after,
      ...(step.kind === "restored" && { restored: true }),
      ...(step.kind === "replay" && { replayed: true }),
      ...(policy.countdown && usedTimeMs !== null && { countdownMs: after.next - usedTimeMs }),
    };
    return change ? change(step, value) : value;
  }
  return { driver, trace };
}

async function check(policy, expected, change) {
  const evidence = createAuthoritativeClockEvidence();
  const { driver, trace } = fixture(policy, change);
  assert.equal(await evidence.api.checkAction(policy, driver), ["room", "verified"].includes(expected));
  assert.equal(evidence.result(), expected);
  return trace;
}

test("calendar and cooldown use Room time at both sides of the boundary", async () => {
  const trace = await check(calendar, "room");
  assert.deepEqual(trace.map(step => step.kind),
    ["missing", "untrusted", "first", "repeat", "client-shift", "restored", "before", "boundary"]);
  const [, , first, repeat, shifted, , before, after] = trace;
  assert.ok(Object.isFrozen(first));
  assert.equal(first.inputTimestamp, calendar.boundaryMs);
  assert.equal(repeat.clientDay, "2031-06-12");
  assert.equal(shifted.clientDay, "2031-06-13");
  assert.notEqual(shifted.clientTimeMs, repeat.clientTimeMs);
  assert.notEqual(shifted.clientTimeZone, repeat.clientTimeZone);
  assert.equal(shifted.serverTimeMs, repeat.serverTimeMs);
  assert.equal(before.inputTimestamp, before.serverTimeMs + 1);
  assert.equal(after.inputTimestamp, after.serverTimeMs - 1);
  await check(cooldown, "room");
});

test("verified fallbacks use an isolated replay and remain subordinate to Room time", async () => {
  for (const fallback of ["input", "host"]) {
    const trace = await check({ ...calendar, fallback, hostVerified: true, replayable: true }, "verified");
    const first = trace.find(step => step.kind === "first");
    const replay = trace.find(step => step.kind === "replay");
    assert.deepEqual({ ...replay, kind: "first" }, first);
    assert.equal(Object.hasOwn(first, "serverTimeMs"), false);
    assert.equal(trace.some(step => step.kind === "untrusted"), fallback === "host");
    if (fallback === "host") assert.equal(trace.at(-1).hostTimeMs, calendar.boundaryMs - 1);
  }
  await check({ ...calendar, fallback: "host", hostVerified: true }, "missing");
  await check({ ...calendar, fallback: "host", hostVerified: false, replayable: true }, "mismatch");
});

test("missing observations and uncompleted calls stay missing", async () => {
  const { mode, ...incomplete } = calendar;
  await check(incomplete, "missing");
  await check(calendar, "missing", (step, value) => step.kind === "before" ? { ...value, receipt: {} } : value);
  await check(calendar, "missing", (step, value) => step.kind === "restored" ? undefined : value);
  const evidence = createAuthoritativeClockEvidence();
  const { driver } = fixture(calendar);
  const pending = evidence.api.checkAction(calendar, driver);
  assert.equal(evidence.result(), "missing");
  assert.equal(await pending, true);
  assert.equal(await evidence.api.checkAction(calendar, driver), false);
  assert.equal(evidence.result(), "mismatch");
});

test("contradictory clock, receipt, restored state or projection is a sticky mismatch", async () => {
  for (const [kind, conflict] of [
    ["before", (step, value) => ({ ...value, usedTimeMs: step.inputTimestamp })],
    ["client-shift", (step, value) => ({ ...value, usedTimeMs: step.clientTimeMs })],
    ["first", (_step, value) => ({ ...value, receipt: { ...value.receipt, actionId: "other" } })],
    ["repeat", (_step, value) => ({ ...value, countdownMs: 0 })],
    ["restored", (_step, value) => ({ ...value, restored: false })],
    ["boundary", (_step, value) => ({ ...value, after: value.before })],
  ]) {
    await check(calendar, "mismatch", (step, value) => step.kind === kind ? conflict(step, value) : value);
  }
  await check({ ...cooldown, cooldownMs: Number.MAX_SAFE_INTEGER }, "mismatch");
});
