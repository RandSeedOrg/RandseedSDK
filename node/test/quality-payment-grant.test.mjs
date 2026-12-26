import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createPaymentGrantStore } from "../bin/quality-payment-grant.mjs";

const path = new URL("../../rust/randseed-game-sdk/tests/fixtures/payment-grant-v1.json", import.meta.url);
const { request, response } = JSON.parse(readFileSync(path, "utf8"));
const { payment, mutations: [put] } = request.request;
const { gameId, roomId, userId } = payment;
const { collection, id } = put;

function authorizedStore() {
  const store = createPaymentGrantStore({ gameId, roomId, userId });
  store.authorize(payment);
  return store;
}

test("the game cannot register its own order or write from mismatched paid events", async () => {
  const store = createPaymentGrantStore({ gameId, roomId, userId });
  assert.deepEqual(Object.keys(store.api).sort(), ["commitPaymentGrant", "get"]);
  await assert.rejects(store.api.commitPaymentGrant(request.request), { code: "INVALID_SCOPE" });
  store.authorize(payment);
  for (const override of [{ sku: "wrong-item" }, { userId: "other-player" }, { roomId: "other-room" },
    { gameId: "other-game" }, { amount: "500000" }, { eventId: payment.eventId.toUpperCase() }]) {
    const forged = { ...request.request, payment: { ...payment, ...override } };
    await assert.rejects(store.api.commitPaymentGrant(forged), { code: "INVALID_SCOPE" });
  }
  await assert.rejects(store.api.commitPaymentGrant({ ...request.request, idempotencyKey: "generic" }), { code: "INVALID_INPUT" });
  assert.equal(await store.get(collection, id), null);
  assert.equal(store.receipt(payment.eventId), undefined);
});

test("invalid or contradictory asset values earn no evidence", async () => {
  const store = authorizedStore();
  const malformed = [
    { ...put, id: userId, value: { ...put.value, userId: "other-player" } },
    { ...put, value: { quantity: 1 } }, { ...put, value: { userId } },
    { ...put, value: { ...put.value, fake: { quantity: 1 } } },
    { ...put, value: { ...put.value, quantity: null } },
    { ...put, value: { ...put.value, quantity: Number.MAX_SAFE_INTEGER + 1 } },
    { ...put, op: "delete" },
  ];
  for (const mutation of malformed) {
    await assert.rejects(store.api.commitPaymentGrant({ payment, mutations: [mutation] }), { code: "INVALID_INPUT" });
  }
  await assert.rejects(store.api.commitPaymentGrant({ payment, mutations: [put, put] }), { code: "INVALID_INPUT" });
  const tooLarge = { ...put, value: { ...put.value, label: "a".repeat(64 * 1024) } };
  await assert.rejects(store.api.commitPaymentGrant({ payment, mutations: [tooLarge] }), { code: "DATA_PAYLOAD_TOO_LARGE" });
  assert.equal(await store.get(collection, id), null);
  assert.equal(store.receipt(payment.eventId), undefined);
});

test("a failed transaction cannot leave a document or permanent proof", async () => {
  const store = authorizedStore();
  const wrongRevision = { ...put, id: `${id}:second`, expectedRevision: 1 };
  await assert.rejects(store.api.commitPaymentGrant({ payment, mutations: [put, wrongRevision] }), { code: "DATA_REVISION_CONFLICT" });
  store.failNextWrite();
  await assert.rejects(store.api.commitPaymentGrant(request.request), { code: "GAME_DATA_UNAVAILABLE" });
  assert.equal(await store.get(collection, id), null);
  assert.equal(store.receipt(payment.eventId), undefined);
  assert.deepEqual(await store.api.commitPaymentGrant(request.request), response.data);
  assert.equal((await store.get(collection, id)).value.quantity, 1);
});

test("a lost response and stale replay preserve one grant while another paid event can commit", async () => {
  const store = authorizedStore();
  store.loseNextReply();
  await assert.rejects(store.api.commitPaymentGrant(request.request), TypeError);
  assert.deepEqual(store.receipt(payment.eventId), response.data);
  const recomputed = { ...put, expectedRevision: 1, value: { ...put.value, quantity: 2 } };
  const replay = await store.api.commitPaymentGrant({ payment, mutations: [recomputed] });
  assert.deepEqual(replay, response.data);
  assert.equal((await store.get(collection, id)).value.quantity, 1);

  const otherId = payment.eventId.replace(/.$/, "1");
  const otherPayment = { ...payment, eventId: otherId, orderId: otherId };
  store.authorize(otherPayment);
  const noChange = { ...put, expectedRevision: 1 };
  await assert.rejects(store.api.commitPaymentGrant({ payment: otherPayment, mutations: [noChange] }), { code: "INVALID_INPUT" });
  const next = await store.api.commitPaymentGrant({ payment: otherPayment, mutations: [recomputed] });
  assert.equal(next.eventId, otherId);
  assert.equal(next.items[0].revision, 2);
  assert.equal((await store.get(collection, id)).value.quantity, 2);
  assert.deepEqual(store.receipt(payment.eventId), response.data);
});
