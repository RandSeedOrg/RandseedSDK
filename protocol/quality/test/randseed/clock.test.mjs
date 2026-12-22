import { createGuardedPhase, recoverAction } from "../../adapter.mjs";

export default async function clock({ assert, capabilities, skip }) {
  if (!capabilities.includes("guardV2")) return skip();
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
