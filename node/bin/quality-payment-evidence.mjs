import { isDeepStrictEqual } from "node:util";
import { loadPaymentBinding } from "./quality-payment-binding.mjs";
import { createPaymentDriver, MissingPaymentEvidence } from "./quality-payment-driver.mjs";

class PaymentEvidenceFailure extends Error {}

function comparisons(state) {
  function equal(value, expected) {
    if (!isDeepStrictEqual(value, expected)) throw new PaymentEvidenceFailure();
    state.assertions += 1;
  }
  return {
    equal,
    async inventory(driver, expected) {
      equal(await driver.quantity(), expected);
    },
  };
}

async function send(driver, check, method, response, intent = driver.intent) {
  const before = driver.requests.length;
  driver.respond(response);
  try {
    await driver[method](intent);
  } catch (error) {
    if (response !== "transport-error") throw error;
  }
  if (driver.requests.length === before) throw new MissingPaymentEvidence();
  check.equal(driver.requests.length, before + 1);
  check.equal(driver.pendingResponses.length, 0);
  check.equal(driver.invalidRequest(), false);
}

async function granted(driver, check, previous) {
  if (driver.durable && !driver.proof()) throw new MissingPaymentEvidence();
  await check.inventory(driver, previous + driver.grantUnits);
}

async function mayReject(action) {
  try {
    await action();
  } catch (error) {
    if (error instanceof MissingPaymentEvidence) throw error;
    // Explicitly rejected synthetic events may be ignored or throw. Inventory must stay unchanged.
  }
}

async function rejectMismatchedFulfillments(driver, check, initial) {
  const requestId = driver.requests[0].requestId;
  const wrongOrder = requestId.slice(0, -1) + (requestId.endsWith("0") ? "1" : "0");
  const wrongItem = driver.itemId === "synthetic-other-item" ? "synthetic-different-item" : "synthetic-other-item";
  const overrides = [
    { userId: "synthetic-other-player" }, { gameId: "synthetic-other-game" },
    { sku: wrongItem }, { amount: driver.amountAtomic === "1" ? "2" : "1" },
    { currency: driver.currency === "gcoin" ? "bonus" : "gcoin" },
    { orderId: wrongOrder, eventId: wrongOrder }, { eventId: wrongOrder },
  ];
  for (const override of overrides) {
    await mayReject(() => driver.fulfill(override));
    await check.inventory(driver, initial);
  }
}

async function postedThenFulfillment(driver, check, initial) {
  await send(driver, check, "submit", "POSTED");
  await check.inventory(driver, initial);
  await rejectMismatchedFulfillments(driver, check, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
}

async function cancelAndDecline(driver, check, initial) {
  await driver.cancel({ ...driver.intent, intentId: "fixture-cancelled-purchase" });
  check.equal(driver.requests.length, 0);
  await check.inventory(driver, initial);
  await send(driver, check, "submit", "DECLINED_NO_DEBIT");
  await check.inventory(driver, initial);
}

async function retryIdentity(driver, check, initial) {
  await send(driver, check, "submit", "transport-error");
  await check.inventory(driver, initial);
  await driver.restart();
  await check.inventory(driver, initial);
  await send(driver, check, "retry", "POSTED");
  check.equal(driver.requests[1], driver.requests[0]);
  await check.inventory(driver, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
}

async function pendingOutcomes(driver, check, initial) {
  await send(driver, check, "submit", "PROCESSING");
  await check.inventory(driver, initial);
  await send(driver, check, "retry", "PAYMENT_RESULT_UNRESOLVED");
  await check.inventory(driver, initial);
  await send(driver, check, "retry", "TIMED_OUT");
  await check.inventory(driver, initial);
  check.equal(driver.requests[1], driver.requests[0]);
  check.equal(driver.requests[2], driver.requests[0]);
}

async function duplicateFulfillment(driver, check, initial) {
  await send(driver, check, "submit", "POSTED");
  await driver.fulfill();
  await granted(driver, check, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
  check.equal(driver.requests.length, 1);
}

async function failedWriteRecovery(driver, check, initial) {
  await send(driver, check, "submit", "POSTED");
  driver.failNextWrite();
  await mayReject(() => driver.fulfill());
  await check.inventory(driver, initial);
  await driver.restart();
  await check.inventory(driver, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
}

async function persistenceAcrossInstance(driver, check, initial) {
  await send(driver, check, "submit", "POSTED");
  await driver.fulfill();
  await granted(driver, check, initial);
  await driver.restart();
  await granted(driver, check, initial);
  await driver.fulfill();
  await granted(driver, check, initial);
  check.equal(driver.requests.length, 1);
  if (driver.durable) await recoverLostReplyForSecondOrder(driver, check, initial + driver.grantUnits);
}

async function recoverLostReplyForSecondOrder(driver, check, previous) {
  await send(driver, check, "submit", "POSTED", { ...driver.intent, intentId: "fixture-purchase-2" });
  check.equal(driver.requests[0].requestId !== driver.requests[1].requestId, true);
  await check.inventory(driver, previous);
  driver.loseNextReply();
  await mayReject(() => driver.fulfill());
  await granted(driver, check, previous);
  const original = driver.proof();
  await driver.restart();
  await driver.fulfill();
  await granted(driver, check, previous);
  check.equal(driver.proof(), original);
  check.equal(driver.requests.length, 2);
}

const CASES = [
  ["fulfillment", postedThenFulfillment], ["rejection", cancelAndDecline], ["retry", retryIdentity],
  ["pending", pendingOutcomes], ["duplicate", duplicateFulfillment], ["recovery", failedWriteRecovery],
  ["persistence", persistenceAcrossInstance],
];

export async function verifyPaymentEvidence(root, selected, paymentModules) {
  const binding = await loadPaymentBinding(root, selected, paymentModules);
  if (!binding) return { outcome: "unbound", assertions: 0, phase: "binding" };
  const state = { assertions: 0, phase: "binding" };
  const check = comparisons(state);
  try {
    for (const [phase, exercise] of CASES) {
      state.phase = phase;
      const driver = await createPaymentDriver(binding);
      const initial = await driver.quantity();
      if (!Number.isSafeInteger(initial + driver.grantUnits)) throw new MissingPaymentEvidence();
      await exercise(driver, check, initial);
      check.equal(driver.invalidRequest(), false);
    }
    if (!binding.inventory.collection) return { outcome: "unbound", assertions: state.assertions, phase: "binding" };
    return { outcome: "pass", assertions: state.assertions };
  } catch (error) {
    return {
      outcome: error instanceof MissingPaymentEvidence ? "unbound" : "failed",
      assertions: state.assertions, phase: state.phase,
    };
  }
}
