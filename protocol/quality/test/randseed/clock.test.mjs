import { createClockProjection, createGuardedPhase, recoverAction } from "../../adapter.mjs";

async function checkGuard(assert) {
  const deadlineMs = 1500;
  const game = createGuardedPhase(deadlineMs);
  const input = { phase: "open" };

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

export default async function clock({ assert, capabilities }) {
  checkClockProjection(assert);
  if (capabilities.includes("guardV2")) await checkGuard(assert);
}
