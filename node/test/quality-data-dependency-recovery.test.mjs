import assert from "node:assert/strict";
import test from "node:test";
import { verifyDataDependencyRecovery } from "../../protocol/quality/data-dependency-recovery.mjs";

function deliverReceipt(view, { id, status }, defect) {
  const wrongId = id !== view.pendingId;
  if (wrongId && defect !== "wrong-id" && !(defect === "absent-id" && id === undefined)) {
    if (defect === "duplicate-effect" && view.pendingId === null) view.effects++;
    return;
  }
  view.pendingId = null;
  if (status === "applied" || defect === "rejection-effect") view.effects++;
}

function acceptsRead(read, scope, defect) {
  const inScope = read.scope === scope || defect === "former-room";
  const current = read.revision >= read.minRevision || defect === "stale";
  const acceptsLateRead = read.delayMs <= 1200 || defect !== "discard-late";
  return inScope && current && acceptsLateRead;
}

function walletFixture(defect) {
  let now = 0;
  let retryAt = Infinity;
  let current;
  const reads = [];
  const view = {
    scope: null, verified: false, revision: null, guardReady: false,
    maxReadFlights: 0, dispatchedIds: [], pendingId: null, effects: 0, unrelatedEffects: 0,
  };

  function startRead(request) {
    reads.push({ ...request, due: now + request.delayMs });
    const count = reads.filter(read => read.scope === request.scope).length;
    view.maxReadFlights = Math.max(count, view.maxReadFlights);
  }

  function finishRead(read) {
    if (!acceptsRead(read, current.scope, defect)) return;
    view.verified = true;
    view.guardReady = defect !== "guard-missing";
    view.revision = read.revision;
    if (defect === "replay") steps.submit();
  }

  const steps = {
    open(request) {
      current = request;
      view.scope = request.scope;
      view.verified = false;
      view.revision = null;
      view.guardReady = false;
      retryAt = now + 1500;
      startRead(request);
    },
    advance({ ms }) {
      now += ms;
      for (const read of reads.filter(entry => entry.due <= now)) {
        reads.splice(reads.indexOf(read), 1);
        finishRead(read);
      }
      if (now >= retryAt) {
        retryAt = Infinity;
        if (!view.verified && (!reads.some(read => read.scope === current.scope) || defect === "duplicate-read")) {
          startRead(current);
        }
      }
    },
    submit() {
      if (!view.guardReady && defect !== "unsafe-send") return;
      const wireId = "sdk-action-" + view.dispatchedIds.length;
      view.pendingId = wireId;
      view.dispatchedIds.push(wireId);
    },
    unrelated() {
      if (defect !== "blocks-unrelated") view.unrelatedEffects++;
    },
    receipt: step => deliverReceipt(view, step, defect),
  };
  return { run: step => steps[step.type](step), observe: () => structuredClone(view) };
}

test("naturally consumes a 2300ms scoped read and correlates a new guarded action", async () => {
  await verifyDataDependencyRecovery({ assert }, () => walletFixture());
});

for (const [defect, message] of [
  ["discard-late", /accept the late current read/],
  ["duplicate-read", /must not overlap a read/],
  ["unsafe-send", /must not dispatch an earlier/],
  ["blocks-unrelated", /Unrelated actions progress/],
  ["stale", /Unconfirmed data must not authorize/],
  ["former-room", /Unconfirmed data must not authorize/],
  ["guard-missing", /restores the dependent Guard/],
  ["replay", /must not replay or synthesize/],
  ["absent-id", /receipt ID cannot settle/],
  ["wrong-id", /receipt ID cannot settle/],
  ["duplicate-effect", /exactly once/],
  ["rejection-effect", /rejection cannot confirm/],
]) {
  test("late Game Data verification detects " + defect, async () => {
    await assert.rejects(verifyDataDependencyRecovery({ assert }, () => walletFixture(defect)), message);
  });
}
