import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodePaymentFulfilledCommand, PlatformClient, PlatformDataError, PlatformDataTransportError } from "../dist/index.js";

function fixture(name) {
  const path = `../../rust/randseed-game-sdk/tests/fixtures/${name}.json`;
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
}

const { request, response } = fixture("payment-grant-v1");
const { payment, mutations } = request.request;
const [put] = mutations;
const [item] = response.data.items;

function isolatedData(reply = () => Response.json(response)) {
  const calls = [];
  const { data } = new PlatformClient({
    vhostMap: { "platform.data": "http://data.test/" },
    async fetch(url, init) {
      calls.push([String(url), init.method, JSON.parse(init.body)]);
      return reply();
    },
  });
  return { data, calls };
}

test("the decoded host command is sent in the exact durable payment grant envelope", async () => {
  const grant = isolatedData();
  const event = decodePaymentFulfilledCommand(fixture("payment-fulfillment-v1"));
  assert.deepEqual(event, payment);
  assert.deepEqual(await grant.data.commitPaymentGrant({ payment: event, mutations }), response.data);
  assert.deepEqual(grant.calls, [["http://data.test/mutate", "POST", request]]);
});

test("recomputed puts can receive the original committed items on replay", async () => {
  const grant = isolatedData();
  const next = { ...put, id: `${payment.userId}:different-key`, expectedRevision: 10 };
  const result = await grant.data.commitPaymentGrant({ payment, mutations: [next] });
  assert.deepEqual(result, response.data);
  assert.deepEqual(grant.calls[0][2].request.mutations, [next]);
});

test("invalid puts or mixed payment fields are rejected before sending", async () => {
  const grant = isolatedData();
  const invalid = [
    { ...request.request, idempotencyKey: "generic-fallback" },
    { ...request.request, environment: "dev.preview" },
    { payment: { ...payment, orderId: "bad-order" }, mutations },
    { payment: { ...payment, amount: 250000 }, mutations },
    { payment, mutations: [] },
    { payment, mutations: Array(26).fill(put) },
    { payment, mutations: [put, put] },
    { payment, mutations: [{ ...put, op: "delete" }] },
    { payment, mutations: [{ ...put, expectedRevision: Number.MAX_SAFE_INTEGER + 1 }] },
    { payment, mutations: [{ ...put, value: { quantity: 1 } }] },
    { payment, mutations: [{ ...put, value: { userId: payment.userId } }] },
    { payment, mutations: [{ ...put, value: { ...put.value, nested: { quantity: 1 } } }] },
    { payment, mutations: [{ ...put, id: payment.userId, value: { userId: "another-player", quantity: 1 } }] },
  ];
  for (const input of invalid) await assert.rejects(grant.data.commitPaymentGrant(input), TypeError);
  assert.deepEqual(grant.calls, []);
});

test("a generic success, foreign receipt, or invalid committed item leaves the outcome unknown", async () => {
  const invalid = [
    null, { idempotencyKey: payment.eventId, items: [item] },
    { ...response.data, eventId: response.data.eventId.toUpperCase() },
    { ...response.data, orderId: "another-order" },
    { ...response.data, items: [] }, { ...response.data, items: [item, item] },
    { ...response.data, items: [{ ...item, revision: 0 }] },
    { ...response.data, items: [{ ...item, revision: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...response.data, items: [{ ...item, deleted: true }] },
    { ...response.data, items: [{ ...item, value: put.value }] },
  ];
  for (const data of invalid) {
    const grant = isolatedData(() => Response.json({ success: true, data }));
    await assert.rejects(grant.data.commitPaymentGrant(request.request), { name: PlatformDataError.name,
      status: 200, code: "GAME_DATA_INVALID_RESPONSE" });
    assert.equal(grant.calls.length, 1);
  }
});

test("an unsupported host or lost write response never causes a fallback write", async () => {
  const legacy = isolatedData(() => Response.json({ success: false, code: "INVALID_INPUT" }, { status: 400 }));
  await assert.rejects(legacy.data.commitPaymentGrant(request.request), { name: PlatformDataError.name,
    status: 400, code: "INVALID_INPUT" });
  assert.deepEqual(legacy.calls, [["http://data.test/mutate", "POST", request]]);

  const lost = isolatedData(() => { throw new TypeError("Synthetic lost response"); });
  await assert.rejects(lost.data.commitPaymentGrant(request.request), PlatformDataTransportError);
  assert.deepEqual(lost.calls, [["http://data.test/mutate", "POST", request]]);
});
