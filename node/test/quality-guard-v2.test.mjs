import assert from "node:assert/strict";
import test from "node:test";
import { createGuardV2Evidence } from "../bin/quality-guard-v2.mjs";

const delays = [100, 500, 1000, 1500];

function delayed(delayMs) {
  const actionId = `move-${delayMs}`;
  return {
    data: { action: "move", actionGuard: "turn:one" }, originalGuard: "turn:one",
    actionId, receipt: { actionId, status: "applied" }, delayMs,
    before: { moves: [] }, after: { moves: [{ name: "move" }] },
  };
}

function rejected(kind) {
  const data = delayed(100);
  return {
    ...data, actionId: kind, receipt: { actionId: kind, status: "rejected" },
    after: { moves: [] }, deadlineMs: 1500, processedAtMs: 1500, currentGuard: "turn:two",
  };
}

function duplicate() {
  const data = delayed(100);
  return { ...data, before: structuredClone(data.after) };
}

function finish(collector, replay = duplicate()) {
  const { checkCase } = collector.api;
  assert.equal(checkCase("duplicate", replay), true);
  assert.equal(checkCase("stale", rejected("stale")), true);
  for (const delay of delays) assert.equal(checkCase("delayed", delayed(delay)), true);
  assert.equal(checkCase("expired", rejected("expired")), true);
}

test("checks a complete matrix for one action with immutable projected effects", () => {
  const collector = createGuardV2Evidence();
  const replay = duplicate();
  assert.equal(collector.api.checkCase("duplicate", replay), true);
  replay.after.moves[0].name = "changed after observation";
  replay.data.action = "other";
  finish(collector, { ...duplicate(), after: { moves: [{ name: "move" }] } });
  assert.deepEqual(collector.result(), { status: "passed", action: "move" });
  const rejectedReplay = createGuardV2Evidence();
  const second = duplicate();
  second.receipt.status = "rejected";
  finish(rejectedReplay, second);
  assert.deepEqual(rejectedReplay.result(), { status: "passed", action: "move" });
});

test("missing fields, placeholders, and repeated samples leave the matrix missing", () => {
  const collector = createGuardV2Evidence();
  const { checkCase } = collector.api;
  assert.deepEqual(collector.result(), { status: "missing" });
  assert.equal(checkCase("expired", { ...rejected("expired"), processedAtMs: undefined }), false);
  assert.equal(checkCase("stale", { ...rejected("stale"), after: {} }), false);
  assert.equal(checkCase("delayed", { ...delayed(100), originalGuard: undefined }), false);
  for (const delay of delays) if (delay !== 500) assert.equal(checkCase("delayed", delayed(delay)), true);
  assert.equal(checkCase("delayed", delayed(100)), true);
  assert.equal(checkCase("duplicate", duplicate()), true);
  assert.equal(checkCase("stale", rejected("stale")), true);
  assert.equal(checkCase("expired", rejected("expired")), true);
  assert.deepEqual(collector.result(), { status: "missing" });
});

test("contradictions are sticky even when the caller ignores checkCase results", () => {
  const cases = [
    ["untested", delayed(100)],
    ["delayed", { ...delayed(100), delayMs: 499 }],
    ["delayed", { ...delayed(100), originalGuard: "other" }],
    ["delayed", { ...delayed(100), actionId: " bad " }],
    ["delayed", { ...delayed(100), receipt: { actionId: "other", status: "applied" } }],
    ["delayed", { ...delayed(100), after: delayed(100).before }],
    ["expired", { ...rejected("expired"), deadlineMs: 1499 }],
    ["expired", { ...rejected("expired"), receipt: { actionId: "expired", status: "queued" } }],
    ["stale", { ...rejected("stale"), currentGuard: "turn:one" }],
    ["stale", { ...rejected("stale"), after: { moves: ["side effect"] } }],
  ];
  for (const [kind, observation] of cases) {
    const collector = createGuardV2Evidence();
    assert.equal(collector.api.checkCase(kind, observation), false);
    assert.equal(collector.api.checkCase("delayed", delayed(100)), false);
    assert.deepEqual(collector.result(), { status: "mismatch" }, kind);
  }
});

test("replay must match a retained submission and action IDs identify distinct inputs", () => {
  const replay = createGuardV2Evidence();
  const wrong = { moves: ["another move"] };
  assert.equal(replay.api.checkCase("duplicate", { ...duplicate(), before: wrong, after: wrong }), true);
  assert.equal(replay.api.checkCase("delayed", delayed(100)), false);
  assert.deepEqual(replay.result(), { status: "mismatch" });

  const collector = createGuardV2Evidence();
  assert.equal(collector.api.checkCase("delayed", delayed(100)), true);
  assert.equal(collector.api.checkCase("delayed", { ...delayed(100), delayMs: 500 }), false);
  assert.deepEqual(collector.result(), { status: "mismatch" });

  const changedData = createGuardV2Evidence();
  const replayed = duplicate();
  replayed.data.amount = 5;
  assert.equal(changedData.api.checkCase("delayed", delayed(100)), true);
  assert.equal(changedData.api.checkCase("duplicate", replayed), false);

  const changedBefore = createGuardV2Evidence();
  assert.equal(changedBefore.api.checkCase("delayed", delayed(100)), true);
  assert.equal(changedBefore.api.checkCase("delayed", { ...delayed(100), before: { moves: ["before"] } }), false);
});

test("non-JSON projections and accessors produce bounded mismatch evidence", () => {
  const cycle = {};
  cycle.self = cycle;
  const accessor = { get effect() { throw new Error("private marker"); } };
  for (const after of [cycle, accessor, { effect: Infinity }, { effect() {} }, { list: [,] }, { date: new Date() }]) {
    const collector = createGuardV2Evidence();
    assert.equal(collector.api.checkCase("delayed", { ...delayed(100), after }), false);
    assert.deepEqual(collector.result(), { status: "mismatch" });
  }
});

function adaptiveDelayed(delayMs, policy) {
  const sample = { ...delayed(delayMs), policy };
  if (typeof policy.validForMs === "number" && delayMs >= policy.validForMs) sample.receipt.status = "rejected";
  if (sample.receipt.status === "rejected" || policy.idempotent) sample.after = structuredClone(sample.before);
  return sample;
}

function adaptiveDuplicate(delayMs, policy) {
  const sample = adaptiveDelayed(delayMs, policy);
  return { ...sample, before: structuredClone(sample.after) };
}

function finishAdaptive(collector, policy, selectedDelays = delays, replayDelay = selectedDelays[0]) {
  const { checkCase } = collector.api;
  assert.equal(checkCase("duplicate", adaptiveDuplicate(replayDelay, policy)), true);
  assert.equal(checkCase("stale", { ...rejected("stale"), policy }), true);
  for (const delay of selectedDelays) assert.equal(checkCase("delayed", adaptiveDelayed(delay, policy)), true);
  if (policy.validForMs !== null) assert.equal(checkCase("expired", { ...rejected("expired"), policy }), true);
}

test("timed policies validate both sides of the window and reject at equality", () => {
  for (const validForMs of [800, 500]) {
    const collector = createGuardV2Evidence();
    finishAdaptive(collector, { validForMs });
    assert.deepEqual(collector.result(), { status: "passed", action: "move" });
  }
  const window = { validForMs: 500 };
  const collector = createGuardV2Evidence();
  assert.equal(collector.api.checkCase("delayed", { ...delayed(500), policy: window }), false);
  assert.deepEqual(collector.result(), { status: "mismatch" });
});

test("a timed matrix requires an explicit expiry boundary beyond its rejected delay samples", () => {
  const collector = createGuardV2Evidence();
  const policy = { validForMs: 500 };
  const { checkCase } = collector.api;
  for (const delay of delays) assert.equal(checkCase("delayed", adaptiveDelayed(delay, policy)), true);
  assert.equal(checkCase("duplicate", adaptiveDuplicate(100, policy)), true);
  assert.equal(checkCase("stale", { ...rejected("stale"), policy }), true);
  assert.deepEqual(collector.result(), { status: "missing" });
  assert.equal(checkCase("expired", { ...rejected("expired"), policy }), true);
  assert.deepEqual(collector.result(), { status: "passed", action: "move" });
});

test("very short validity requires an immediate applied sample even with all four expired samples", () => {
  for (const validForMs of [1, 100]) {
    const collector = createGuardV2Evidence();
    const policy = { validForMs };
    finishAdaptive(collector, policy, delays, 0);
    assert.deepEqual(collector.result(), { status: "missing" });
    assert.equal(collector.api.checkCase("delayed", adaptiveDelayed(0, policy)), true);
    assert.deepEqual(collector.result(), { status: "passed", action: "move" });
  }
  const collector = createGuardV2Evidence();
  assert.equal(collector.api.checkCase("delayed", adaptiveDelayed(0, { validForMs: 101 })), false);
  assert.deepEqual(collector.result(), { status: "mismatch" });
});

test("a deadline-free policy skips only expiry and idempotent success may leave state unchanged", () => {
  for (const policy of [{ validForMs: null }, { validForMs: null, idempotent: true }, { idempotent: true }]) {
    const collector = createGuardV2Evidence();
    finishAdaptive(collector, policy);
    assert.deepEqual(collector.result(), { status: "passed", action: "move" });
  }
  const invalid = createGuardV2Evidence();
  assert.equal(invalid.api.checkCase("expired", { ...rejected("expired"), policy: { validForMs: null } }), false);
  assert.deepEqual(invalid.result(), { status: "mismatch" });
});

test("an applied receipt, expiry boundary and unchanged rejected effects remain required", () => {
  const policy = { validForMs: 800, idempotent: true };
  const cases = [
    ["delayed", { ...adaptiveDelayed(100, policy), receipt: { actionId: "move-100", status: "rejected" } }],
    ["delayed", { ...adaptiveDelayed(1000, policy), after: delayed(1000).after }],
    ["expired", { ...rejected("expired"), policy, processedAtMs: 1499 }],
    ["stale", { ...rejected("stale"), policy, currentGuard: "turn:one" }],
    ["stale", { ...rejected("stale"), policy, after: delayed(100).after }],
  ];
  for (const [kind, sample] of cases) {
    const collector = createGuardV2Evidence();
    assert.equal(collector.api.checkCase(kind, sample), false);
    assert.deepEqual(collector.result(), { status: "mismatch" });
  }
});

test("duplicate evidence cannot replay a rejected delay", () => {
  const collector = createGuardV2Evidence();
  const policy = { validForMs: 800 };
  assert.equal(collector.api.checkCase("duplicate", adaptiveDuplicate(1000, policy)), true);
  assert.equal(collector.api.checkCase("delayed", adaptiveDelayed(1000, policy)), false);
  assert.deepEqual(collector.result(), { status: "mismatch" });
});

test("adaptive policies allow equivalent defaults and reject drift, skipping and invalid shapes", () => {
  const defaults = createGuardV2Evidence();
  assert.equal(defaults.api.checkCase("delayed", delayed(100)), true);
  finishAdaptive(defaults, { idempotent: false });
  assert.deepEqual(defaults.result(), { status: "passed", action: "move" });
  const bad = [{ validForMs: "800" }, { validForMs: 0 }, { validForMs: Infinity },
    { validForMs: -20 }, { validForMs: 0.5 }, { validForMs: undefined }, { idempotent: undefined },
    { idempotent: 1 }, { skip: true }, null, { get validForMs() { throw new Error("private"); } }];
  for (const policy of bad) {
    const collector = createGuardV2Evidence();
    assert.equal(collector.api.checkCase("delayed", { ...delayed(100), policy }), false);
    assert.deepEqual(collector.result(), { status: "mismatch" });
  }
  const drift = createGuardV2Evidence();
  assert.equal(drift.api.checkCase("delayed", adaptiveDelayed(100, { validForMs: 800 })), true);
  assert.equal(drift.api.checkCase("delayed", adaptiveDelayed(500, { validForMs: 700 })), false);
  assert.deepEqual(drift.result(), { status: "mismatch" });
});
