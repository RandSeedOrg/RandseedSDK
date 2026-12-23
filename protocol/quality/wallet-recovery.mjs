const firstIntent = "fixture-wallet-unavailable";
const freshIntent = "fixture-wallet-recovered";

function checkUnverified(assert, driver, message) {
  const observed = driver.observe();
  assert.equal(observed.verified, false, message);
  assert.deepEqual(observed.claimAttempts, [firstIntent], "An uncertain wallet must not replay the original request");
  assert.deepEqual(observed.appliedClaims, [], "An unverified wallet must not mutate a claim");
}

async function checkWalletRecovery(assert, driver) {
  await driver.run({ type: "refresh", outcome: "unavailable" });
  assert.equal((await driver.run({ type: "claim", requestId: firstIntent })).status, "rejected");
  checkUnverified(assert, driver, "Unavailable authoritative data leaves the wallet unverified");
  await driver.run({ type: "unrelated" });
  assert.equal(driver.observe().unrelatedEffects, 1, "Wallet recovery must not stop unrelated actions");

  await driver.run({ type: "hold-write" });
  await driver.run({ type: "refresh", outcome: "stale" });
  checkUnverified(assert, driver, "A stale read cannot authorize gameplay while a write is pending");
  await driver.run({ type: "refresh", outcome: "budget-exhausted" });
  checkUnverified(assert, driver, "Exhausted read budget leaves the wallet unverified");
  await driver.run({ type: "acknowledge-write" });
  checkUnverified(assert, driver, "A write acknowledgment does not substitute for a fresh read");
  await driver.run({ type: "refresh", outcome: "fresh" });
  const ready = driver.observe();
  assert.equal(ready.verified, true, "A fresh authoritative read after recovery unlocks the wallet");
  assert.deepEqual(ready.claimAttempts, [firstIntent], "Recovery must not resend the original request");
  assert.deepEqual(ready.appliedClaims, []);
  assert.equal((await driver.run({ type: "claim", requestId: freshIntent })).status, "applied");
  assert.deepEqual(driver.observe().claimAttempts, [firstIntent, freshIntent]);
  assert.deepEqual(driver.observe().appliedClaims, [freshIntent], "Only the new explicit intent may apply");
}

async function checkWriteLane(assert, driver) {
  await driver.run({ type: "reset-adjustments", balance: 100 });
  await driver.run({ type: "adjust", delta: 15 });
  await driver.run({ type: "adjust", delta: -15 });
  await driver.run({ type: "flush" });
  const empty = driver.observe();
  assert.equal(empty.writeLane, "idle", "A nonempty batch with a net-zero delta must release the write lane");
  assert.equal(empty.durableBalance, 100);
  assert.deepEqual(empty.persistedAdjustments, []);

  await driver.run({ type: "adjust", delta: 30 });
  await driver.run({ type: "flush" });
  await driver.run({ type: "flush" });
  const recovered = driver.observe();
  assert.equal(recovered.writeLane, "idle");
  assert.equal(recovered.durableBalance, 130, "The next adjustment must reach durable storage");
  assert.deepEqual(recovered.persistedAdjustments, [30], "The next nonzero adjustment persists exactly once");
}

/**
 * **Interface level: Optional.** Run this within a game-bound cold-start
 * scenario for a wallet that must recover after an unavailable read.
 * Requires counted assertions and a driver that runs actual game code,
 * controls its local storage double, and observes real game effects.
 * Omitting this helper leaves wallet recovery to your own scenario.
 * Use synthetic records and stable fixture IDs. This is local evidence.
 */
export async function verifyWalletRecovery({ assert }, driver) {
  await checkWalletRecovery(assert, driver);
  await checkWriteLane(assert, driver);
}
