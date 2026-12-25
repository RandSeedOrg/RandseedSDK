import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { test } from "node:test";
import { createGameServer, decodePaymentFulfilledCommand } from "../dist/index.js";

function fixture(relativePath) {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

const command = fixture("../../rust/randseed-game-sdk/tests/fixtures/payment-fulfillment-v1.json");
const { manifest } = fixture("../../protocol/fixtures/room-host-v1.json");

test("decodes and copies the existing trusted fulfillment payload", () => {
  const event = decodePaymentFulfilledCommand(command);
  assert.deepEqual(event, command.data);
  assert.notEqual(event, command.data);
  assert.equal(decodePaymentFulfilledCommand({ type: "reset" }), undefined);
  assert.equal(decodePaymentFulfilledCommand({ type: "item_granted", data: command.data }), undefined);
});

test("retains supported UUID spellings and exact amounts", () => {
  const upper = command.data.eventId.toUpperCase();
  const ids = [upper, upper.replaceAll("-", ""), `urn:uuid:${upper}`, `{${upper}}`];
  for (const eventId of ids) {
    const data = { ...command.data, eventId, orderId: eventId, currency: "bonus", amount: "18446744073709551615" };
    assert.deepEqual(decodePaymentFulfilledCommand({ ...command, data }), data);
  }
  const data = { ...command.data, amount: "1" };
  assert.deepEqual(decodePaymentFulfilledCommand({ ...command, data }), data);
});

test("malformed fulfillment is rejected before the game uses it", () => {
  const invalid = [
    { ...command, issuer: "player" },
    { ...command, issuer: undefined },
    { ...command, data: null },
    { ...command, data: [] },
    { ...command, timestamp: undefined },
    { ...command, timestamp: 0 },
    ...[
      { eventId: "not-a-uuid", orderId: "not-a-uuid" }, { orderId: command.data.eventId.toUpperCase() },
      { gameId: " " }, { roomId: "é".repeat(65) }, { userId: "player\u0000" }, { sku: "/bad" },
      { itemName: "x".repeat(161) }, { currency: "USD" }, { amount: "0" }, { amount: "01" },
      { amount: 250000 }, { amount: "18446744073709551616" }, { timestamp: 0 },
      { timestamp: Number.MAX_SAFE_INTEGER + 1 }, { payerPrincipal: "unexpected" },
    ].map(overrides => ({ ...command, data: { ...command.data, ...overrides } })),
  ];
  for (const bad of invalid) assert.throws(() => decodePaymentFulfilledCommand(bad), { code: "INVALID_REQUEST" });
});

test("the SDK onCommand callback receives the event and deduplicates a repeated delivery from saved state", async t => {
  const server = createGameServer({
    manifest: () => manifest,
    onCommand(incoming, state) {
      const event = decodePaymentFulfilledCommand(incoming);
      assert.deepEqual(event, command.data);
      if (state.applied.includes(event.eventId)) return { state };
      return { state: { applied: [...state.applied, event.eventId], units: state.units + 1 } };
    },
  }, 0);
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const endpoint = `http://127.0.0.1:${server.address().port}/onCommand`;
  let state = { applied: [], units: 0 };
  for (let delivery = 0; delivery < 2; delivery += 1) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command, state }),
    });
    assert.equal(response.status, 200);
    ({ state } = await response.json());
    assert.deepEqual(state, { applied: [command.data.eventId], units: 1 });
  }
});
