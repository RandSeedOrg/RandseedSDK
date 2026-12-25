import { createClockProjection, createGuardedPhase, recoverAction } from "../../adapter.mjs";

async function checkGuard(assert) {
  const deadlineMs = 1500;
  const game = createGuardedPhase(deadlineMs);
  const input = { action: "confirm_move", actionGuard: game.guard() };

  assert.equal(game.apply(input, {}), false, "Missing server time cannot authorize a timed move");
  assert.equal(game.apply(input, { serverTimeMs: deadlineMs - 1 }), true);
  assert.equal(game.apply(input, { serverTimeMs: deadlineMs }), false, "Expire before checking the original guard");
  assert.deepEqual(game.state(), { phase: "expired", accepted: 1 }, "The expired move applies no further effects");

  const recover = error => recoverAction(error, () => "reconcile-existing-receipt", () => "offer-new-attempt-from-fresh-state");
  assert.equal(await recover({ code: "TIMEOUT" }), "reconcile-existing-receipt");
  assert.equal(await recover({ status: 409, code: "ROOM_CONFLICT" }), "reconcile-existing-receipt");
  assert.equal(await recover({ status: 409, code: "ROOM_CONFLICT", inputConflict: "stale_tick" }),
    "offer-new-attempt-from-fresh-state");
}

function captureIntent(game, actionId) {
  const originalGuard = game.guard();
  return { data: { action: "confirm_move", actionGuard: originalGuard }, actionId, originalGuard };
}

function businessState(game) {
  const { accepted, phase } = game.state();
  return { accepted, phase };
}

function observeDelivery(game, intent, serverTimeMs, before = businessState(game)) {
  const receipt = game.submit(intent, { serverTimeMs });
  return { ...intent, receipt, before, after: businessState(game) };
}

function observeControl(deadlineMs, serverTimeMs) {
  const control = createGuardedPhase(deadlineMs);
  control.apply(undefined, { serverTimeMs });
  return businessState(control);
}

function checkDelayedEvidence(assert, guardV2, scheduledAtMs, policy) {
  const deadlineMs = scheduledAtMs + policy.validForMs;
  for (const delayMs of [100, 500, 1000, 1500]) {
    const game = createGuardedPhase(deadlineMs);
    const intent = captureIntent(game, `delayed-${delayMs}`);
    const deliveredAtMs = scheduledAtMs + delayMs;
    const first = observeDelivery(game, intent, deliveredAtMs, observeControl(deadlineMs, deliveredAtMs));
    const stillValid = deliveredAtMs < deadlineMs;
    assert.ok(guardV2.checkCase("delayed", { ...first, delayMs, policy }));
    assert.equal(first.receipt.status, stillValid ? "applied" : "rejected");
    assert.deepEqual(first.after, { ...first.before, accepted: first.before.accepted + Number(stillValid) });
    if (delayMs === 100) {
      const replay = observeDelivery(game, intent, deliveredAtMs + 1);
      assert.ok(guardV2.checkCase("duplicate", { ...replay, policy }));
      assert.deepEqual(replay.after, first.after);
    }
  }
}

function checkGuardEvidence(assert, guardV2) {
  const scheduledAtMs = 1000;
  const policy = { validForMs: 800 };
  const deadlineMs = scheduledAtMs + policy.validForMs;
  checkDelayedEvidence(assert, guardV2, scheduledAtMs, policy);
  const staleGame = createGuardedPhase(deadlineMs);
  const staleIntent = captureIntent(staleGame, "stale-case");
  staleGame.advanceTurn();
  const stale = observeDelivery(staleGame, staleIntent, scheduledAtMs);
  assert.ok(guardV2.checkCase("stale", { ...stale, currentGuard: staleGame.guard(), policy }));
  assert.deepEqual(stale.before, stale.after);

  const expiringGame = createGuardedPhase(deadlineMs);
  const expiringIntent = captureIntent(expiringGame, "expired-case");
  const expired = observeDelivery(expiringGame, expiringIntent, deadlineMs, observeControl(deadlineMs, deadlineMs));
  assert.ok(guardV2.checkCase("expired", { ...expired, deadlineMs, processedAtMs: deadlineMs, policy }));
  assert.equal(expiringGame.state().phase, "expired");
  assert.deepEqual(expired.before, expired.after);
}

function checkClockProjection(assert) {
  // Inject host samples and elapsed game time independently. Use public
  // clock and projection outputs from the game under test.
  const initialMs = 60_000;
  const stepMs = 200;
  const initialSample = 1_700_000_000_000;
  const game = createClockProjection(initialMs);
  assert.equal(game.view().remainingMs, initialMs);
  game.tick(stepMs, initialSample);
  assert.equal(game.remaining(), 59_800);
  assert.equal(game.view().remainingMs, 59_800, "An ordinary tick updates the cached private view");
  game.tick(stepMs * 2);
  assert.equal(game.remaining(), 59_600);
  game.tick(stepMs * 3, initialSample + stepMs * 2);
  assert.equal(game.remaining(), 59_400, "Recovering after a missing sample cannot count elapsed time twice");
  assert.equal(game.view().remainingMs, 59_400);
  game.tick(stepMs * 4, initialSample + stepMs * 3 + 10);
  assert.equal(game.remaining(), 59_190, "Consecutive host samples resume authoritative timing");
}

export default async function clock({ assert, capabilities, guardV2 }) {
  checkClockProjection(assert);
  if (capabilities.includes("guardV2")) await checkGuard(assert);
  if (guardV2) checkGuardEvidence(assert, guardV2);
}
