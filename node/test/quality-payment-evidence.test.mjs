import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { loadPaymentBinding } from "../bin/quality-payment-binding.mjs";
import { verifyPaymentEvidence } from "../bin/quality-payment-evidence.mjs";
import { fixture, PAYMENT_DESCRIPTOR, paymentProduction, PRODUCTION } from "./quality-payment-fixture.mjs";

test("the verifier distinguishes retry, duplicate, pending and persistence regressions", async t => {
  for (const [behavior, phase] of [
    ["wrong-retry", "retry"], ["duplicate", "duplicate"], ["nonpersistent", "persistence"], ["wrong-pending", "pending"],
    ["wrong-order", "fulfillment"], ["wrong-cancel", "rejection"], ["wrong-recovery", "recovery"],
  ]) {
    const game = fixture(t, { behavior });
    const result = await verifyPaymentEvidence(game.root, PAYMENT_DESCRIPTOR, [PRODUCTION]);
    assert.deepEqual([result.outcome, result.phase], ["failed", phase]);
    assert.ok(result.assertions > 0);
  }
});

test("a static source never submitting through the injected transport is unverified", async t => {
  const game = fixture(t);
  game.save(PRODUCTION, paymentProduction().replace(
    'if (intent.playerId !== scope.playerId || intent.itemId !== product.itemId) return;',
    'if (platform.purchase) return;',
  ));
  const result = await verifyPaymentEvidence(game.root, PAYMENT_DESCRIPTOR, [PRODUCTION]);
  assert.deepEqual([result.outcome, result.phase], ["unbound", "fulfillment"]);
});

test("unsafe paths and invalid catalog values are rejected as missing binding evidence", async t => {
  const game = fixture(t);
  symlinkSync(join(game.root, PRODUCTION), join(game.root, "linked.mjs"));
  const product = { itemId: "fixture", name: "Fixture", currency: "gcoin", amountAtomic: "1" };
  const cases = [
    { module: "../payments.mjs" },
    { module: "file:///tmp/payments.mjs" },
    { module: "linked.mjs" },
    { product: { ...product, itemId: "not a SKU" } },
    { product: { ...product, name: "x".repeat(161) } },
    { product: { ...product, amountAtomic: "0" } },
    { grantUnits: 0 },
    { inventory: { key: "game", path: ["__proto__"] } },
  ];
  for (const fields of cases) {
    assert.equal(await loadPaymentBinding(game.root, { ...PAYMENT_DESCRIPTOR, ...fields }, [PRODUCTION, "linked.mjs"]), undefined);
  }
});

test("authorized fulfillment comparison binds the actual generated order and durable quantity", async t => {
  const product = { itemId: "synthetic-other-item", name: "Fixture", currency: "gcoin", amountAtomic: "1" };
  const game = fixture(t, { grantUnits: 4, product });
  const result = await verifyPaymentEvidence(game.root, { ...PAYMENT_DESCRIPTOR, grantUnits: 4, product }, [PRODUCTION]);
  assert.equal(result.outcome, "unbound");
  assert.ok(result.assertions > 30);
});
