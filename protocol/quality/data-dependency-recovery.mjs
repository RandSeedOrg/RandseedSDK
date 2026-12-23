const JOIN_BUDGET_MS = 900;
const TICK_BUDGET_MS = 1200;
const RETRY_AT_MS = 1500;
const RESPONSE_DELAY_MS = 2300;
const FIRST_SCOPE = "fixture-room-a";
const SECOND_SCOPE = "fixture-room-b";
const DEPENDENT_INTENT = "fixture-current-intent";

async function open(driver, scope, minRevision, revision) {
  await driver.run({ type: "open", scope, minRevision, revision, delayMs: RESPONSE_DELAY_MS });
}

async function advance(driver, ms) {
  await driver.run({ type: "advance", ms });
}

function pending(assert, driver, scope) {
  const view = driver.observe();
  assert.equal(view.scope, scope, "Recovery must stay scoped to the active Room");
  assert.equal(view.verified, false, "Unconfirmed data must not authorize a dependent action");
  assert.equal(view.revision, null, "Old or pending data cannot establish an authoritative revision");
  assert.equal(view.guardReady, false, "The dependent Guard stays unavailable while data is unverified");
  assert.deepEqual(view.dispatchedIds, [], "Recovery must not dispatch an earlier dependent intent");
  assert.equal(view.effects, 0, "Pending data must not produce dependent effects");
}

function ready(assert, driver, scope, revision) {
  const view = driver.observe();
  assert.equal(view.scope, scope, "Recovery must stay scoped to the active Room");
  assert.equal(view.verified, true, "Normal progression must accept the late current read");
  assert.equal(view.revision, revision, "Recovery must use the current authoritative revision");
  assert.equal(view.guardReady, true, "A fresh authoritative snapshot restores the dependent Guard");
  assert.deepEqual(view.dispatchedIds, [], "Recovery must not replay or synthesize an intent");
  assert.equal(view.effects, 0, "Data recovery alone must not produce a dependent effect");
}

async function checkReceipts(assert, driver) {
  await driver.run({ type: "submit", id: DEPENDENT_INTENT });
  const sent = driver.observe();
  const [dispatchedId] = sent.dispatchedIds;
  assert.equal(sent.dispatchedIds.length, 1, "Only the new guarded intent is sent");
  assert.equal(typeof dispatchedId === "string" && dispatchedId.trim().length > 0, true, "Observe the actual action ID");
  assert.equal(sent.pendingId, dispatchedId, "An acknowledgment leaves the dispatched action pending");
  assert.equal(sent.effects, 0, "An acknowledgment does not confirm an effect");
  const unrelatedId = dispatchedId === "d2794952-03df-4cd3-87b1-ed10623b3133"
    ? "0c7150c7-6c01-4665-8733-489b9f5f9d10" : "d2794952-03df-4cd3-87b1-ed10623b3133";
  for (const receipt of [{}, { id: unrelatedId }]) {
    await driver.run({ type: "receipt", status: "applied", ...receipt });
    const view = driver.observe();
    assert.equal(view.pendingId, dispatchedId, "A missing or unrelated receipt ID cannot settle this intent");
    assert.equal(view.effects, 0, "Only the matching authoritative receipt confirms an effect");
  }
  const applied = { type: "receipt", id: dispatchedId, status: "applied" };
  await driver.run(applied);
  await driver.run(applied);
  const view = driver.observe();
  assert.equal(view.pendingId, null, "The matching authoritative receipt settles the pending intent");
  assert.equal(view.effects, 1, "Duplicate delivery must confirm the new intent exactly once");

  await driver.run({ type: "submit", id: "fixture-rejected-intent" });
  const rejected = driver.observe();
  const rejectedId = rejected.dispatchedIds.at(-1);
  assert.equal(rejected.dispatchedIds.length, 2, "A second explicit intent dispatches once");
  assert.equal(typeof rejectedId === "string" && rejectedId.trim().length > 0 && rejectedId !== dispatchedId,
    true, "Observe a distinct action ID for the second intent");
  assert.equal(rejected.pendingId, rejectedId, "The second acknowledgment stays pending");
  await driver.run({ type: "receipt", id: rejectedId, status: "rejected" });
  assert.equal(driver.observe().pendingId, null, "A matching rejection settles the pending intent");
  assert.equal(driver.observe().effects, 1, "A terminal rejection cannot confirm another effect");
}

async function checkLateCurrentRead(assert, driver) {
  await open(driver, FIRST_SCOPE, 7, 7);
  await advance(driver, JOIN_BUDGET_MS);
  await driver.run({ type: "submit", id: "fixture-blocked-intent" });
  pending(assert, driver, FIRST_SCOPE);
  await driver.run({ type: "unrelated" });
  assert.equal(driver.observe().unrelatedEffects, 1, "Unrelated actions progress while the read is pending");
  await advance(driver, TICK_BUDGET_MS - JOIN_BUDGET_MS);
  pending(assert, driver, FIRST_SCOPE);
  await advance(driver, RETRY_AT_MS - TICK_BUDGET_MS);
  pending(assert, driver, FIRST_SCOPE);
  assert.equal(driver.observe().maxReadFlights, 1, "A retry must not overlap a read for the same scope and key");
  await advance(driver, RESPONSE_DELAY_MS - RETRY_AT_MS);
  ready(assert, driver, FIRST_SCOPE, 7);
  assert.equal(driver.observe().maxReadFlights, 1, "Read concurrency must stay bounded through recovery");
  await checkReceipts(assert, driver);
}

async function checkOldRevision(assert, driver) {
  await open(driver, FIRST_SCOPE, 7, 6);
  await advance(driver, RESPONSE_DELAY_MS);
  pending(assert, driver, FIRST_SCOPE);
}

async function checkReplacedRoom(assert, driver) {
  await open(driver, FIRST_SCOPE, 7, 7);
  await advance(driver, JOIN_BUDGET_MS);
  await open(driver, SECOND_SCOPE, 8, 8);
  await advance(driver, RESPONSE_DELAY_MS - JOIN_BUDGET_MS);
  pending(assert, driver, SECOND_SCOPE);
  await advance(driver, JOIN_BUDGET_MS);
  ready(assert, driver, SECOND_SCOPE, 8);
}

/**
 * @typedef {{type: "open", scope: string, minRevision: number, revision: number, delayMs: number}
 * | {type: "advance", ms: number} | {type: "submit", id: string} | {type: "unrelated"}
 * | {type: "receipt", id?: string, status: "applied" | "rejected"}} RecoveryStep
 */

/**
 * @typedef {{scope: string, verified: boolean, revision: number | null, guardReady: boolean,
 * maxReadFlights: number, dispatchedIds: string[], pendingId: string | null, effects: number,
 * unrelatedEffects: number}} RecoveryObservation
 */

/**
 * @typedef {{run(step: RecoveryStep): void | Promise<void>, observe(): RecoveryObservation}} RecoveryDriver
 */

/**
 * **Interface level: Optional.** Verify recovery for an action that requires
 * current Game Data. Bind each fresh driver to the game's code, a synthetic
 * service and controlled time. This fixture tests one in-flight read per scope and
 * key. With a different safe retry policy, provide equivalent game-bound
 * evidence in the selected scenario instead.
 * @param {{assert: {equal: Function, deepEqual: Function}}} context Selected scenario context with counted assertions.
 * @param {() => RecoveryDriver} createDriver Fresh game and transport state for each case.
 */
export async function verifyDataDependencyRecovery({ assert }, createDriver) {
  await checkLateCurrentRead(assert, createDriver());
  await checkOldRevision(assert, createDriver());
  await checkReplacedRoom(assert, createDriver());
}
