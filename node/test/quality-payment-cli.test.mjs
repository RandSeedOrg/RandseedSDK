import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BUILD, fixture, PAYMENT_DESCRIPTOR, paymentProduction, PRODUCTION } from "./quality-payment-fixture.mjs";

const PAYMENT = "payments";
const MISSING = "PAYMENT_EVIDENCE_REQUIRED";
const UNBOUND = "PAYMENT_EVIDENCE_UNAVAILABLE";
const evidence = report => report.checks.find(check => check.group === PAYMENT);

test("full preflight drives the real production handlers for the configured catalog and bundle", BUILD, t => {
  const product = { itemId: "cave-potion", name: "Cave Potion", currency: "bonus", amountAtomic: "90000" };
  const game = fixture(t, { product, grantUnits: 3, durable: true });
  game.commit();
  assert.equal(evidence(game.preflight(2, "--read-only")).code, "QUALITY_SCENARIO_NOT_RUN");
  const result = evidence(game.preflight(0));
  assert.equal(result.code, "QUALITY_SCENARIO_PASSED");
  assert.ok(result.assertions > 30);
});

test("a generic inventory change or a game-authored receipt cannot prove the grant", BUILD, t => {
  const legacy = fixture(t);
  legacy.commit();
  assert.equal(evidence(legacy.preflight(2)).code, UNBOUND);

  const forged = fixture(t, { durable: true, behavior: "forged-grant" });
  forged.commit();
  assert.equal(evidence(forged.preflight(2)).code, UNBOUND);

  const falseEffect = fixture(t, { durable: true, behavior: "wrong-product-grant" });
  falseEffect.commit();
  assert.equal(evidence(falseEffect.preflight(1)).code, "QUALITY_SCENARIO_FAILED");
});

test("an incorrect POSTED grant fails despite an unrelated passing assets assertion", BUILD, t => {
  const game = fixture(t, { behavior: "wrong-posted",
    quality: { capabilities: ["purchases"], scenarios: ["assets", PAYMENT] } });
  game.commit();
  const report = game.preflight(1);
  assert.deepEqual([evidence(report).code, evidence(report).paymentCase], ["QUALITY_SCENARIO_FAILED", "fulfillment"]);
  assert.ok(report.checks.some(item => item.group === "assets" && item.status === "PASS" && item.assertions === 1));
});

test("legacy or absent payment plans cannot obtain payment coverage from arbitrary assertions", BUILD, t => {
  for (const quality of [null, { capabilities: ["purchases"], scenarios: ["assets"] },
    { capabilities: ["statistics"], scenarios: ["assets"] }]) {
    const game = fixture(t, { quality });
    game.commit();
    const report = game.preflight(2);
    assert.ok(report.checks.some(item => [MISSING, "QUALITY_COVERAGE_MISSING"].includes(item.code)));
    assert.ok(!evidence(report));
  }
});

test("the payment descriptor cannot execute and declare its own successful test", BUILD, t => {
  const game = fixture(t);
  game.save("test/randseed/payments.test.mjs", 'process.exit(0); export default ({ assert }) => assert.ok(true);');
  game.commit();
  assert.equal(evidence(game.preflight(2)).code, UNBOUND);
});

test("test-only factories and unreachable production purchase modules cannot pass", BUILD, t => {
  const testOnly = fixture(t);
  testOnly.save("test/randseed/adapter.mjs", paymentProduction());
  testOnly.save("test/randseed/payments.test.mjs", "export default " + JSON.stringify({
    ...PAYMENT_DESCRIPTOR, module: "test/randseed/adapter.mjs",
  }) + ";");
  testOnly.commit();
  assert.equal(evidence(testOnly.preflight(2)).code, UNBOUND);

  const unreachable = fixture(t);
  unreachable.save("server/unused-purchase.mjs", paymentProduction());
  unreachable.commit();
  assert.equal(evidence(unreachable.preflight(2)).code, UNBOUND);
});

test("production handlers may be re-exported from a bounded linked module", BUILD, t => {
  const game = fixture(t, { durable: true });
  game.save(PRODUCTION, 'export { createPaymentHandlers } from "./real-purchases.mjs";\n');
  game.save("server/real-purchases.mjs", paymentProduction("correct", undefined, 1, true));
  game.commit();
  assert.equal(evidence(game.preflight(0)).code, "QUALITY_SCENARIO_PASSED");
});

test("the documented adapter binds the real handler and the six-field transport", BUILD, t => {
  const guide = readFileSync(new URL("../../protocol/quality/payments.md", import.meta.url), "utf8");
  const [descriptor, adapter] = [...guide.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map(match => match[1]);
  const service = paymentProduction("correct", undefined, 1, true)
    .replace("createPaymentHandlers({ platform, storage, scope })", "openPaymentService({ purchase, intents: storage, actor, grantData })")
    .replaceAll("platform.purchase(", "purchase(")
    .replaceAll("platform.data.", "grantData.")
    .replaceAll("scope.", "actor.");
  const game = fixture(t);
  game.save(PRODUCTION, adapter);
  game.save("server/payment-service.mjs", service);
  game.save("test/randseed/payments.test.mjs", descriptor);
  game.commit();
  const result = evidence(game.preflight(0));
  assert.equal(result.code, "QUALITY_SCENARIO_PASSED");
  assert.ok(result.assertions > 30);
});
