import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PRODUCTION = "server/payments.mjs";
const CATALOG = { itemId: "health-potion", name: "Health Potion", currency: "gcoin", amountAtomic: "250000" };
export const PAYMENT_DESCRIPTOR = {
  module: PRODUCTION, factory: "createPaymentHandlers",
  inventory: { key: "game", path: ["players", "$playerId", "items", "$itemId"] },
};
export const GRANT_DESCRIPTOR = {
  ...PAYMENT_DESCRIPTOR, inventory: { collection: "inventory", id: "$playerId", path: ["quantity"] },
};

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
export const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };

const SOURCE = `
import { randomUUID } from "node:crypto";
const product = __PRODUCT__;
const empty = () => ({ players: {}, requests: {}, applied: [] });

export function createPaymentHandlers({ platform, storage, scope }) {
  async function submit(intent) {
    if (intent.playerId !== scope.playerId || intent.itemId !== product.itemId) return;
    const candidate = randomUUID();
    const state = await storage.update("game", prior => {
      const value = prior ?? empty();
      value.requests[intent.intentId] ??= candidate;
      return value;
    });
    const requestId = __REQUEST_ID__;
    const { itemId, name, currency, amountAtomic } = product;
    const result = await platform.purchase({ requestId, playerId: scope.playerId, itemId, name, currency, amountAtomic });
    __EARLY_GRANT__
    return result;
  }

  function grant(value) {
    const player = value.players[scope.playerId] ??= { items: {} };
    player.items[product.itemId] = (player.items[product.itemId] ?? 0) + __UNITS__;
    return value;
  }

  __CANCEL__
  __EPHEMERAL__
  async function onCommand(command) {
    const event = command.data;
    if (command.type !== "PAYMENT_FULFILLED" || command.issuer !== "PLATFORM_PAYMENT_OUTBOX") return;
    if (event.userId !== scope.userId || event.gameId !== scope.gameId) return;
    if (event.sku !== product.itemId || event.itemName !== product.name
      || event.currency !== product.currency || event.amount !== product.amountAtomic) return;
    __APPLY_PAYMENT__
  }
  return { submit, retry: submit, cancel, onCommand };
}
`;

const LEGACY_GRANT = `
    await storage.update("game", prior => {
      const value = prior ?? empty();
      __RECOVERY_GUARD__
      __ORDER_GUARD__
      __DUPLICATE__
      __PERSIST_ID__
      return grant(value);
    })__WRITE_ERROR__;
    __AFTER_WRITE__
`;

const DURABLE_GRANT = `
    const state = await storage.read("game");
    if (!Object.values(state?.requests ?? {}).includes(event.orderId) || event.eventId !== event.orderId) return;
    const id = scope.playerId;
    const prior = await platform.data.get("inventory", id);
    const quantity = (prior?.value?.quantity ?? 0) + __UNITS__;
    const mutation = { op: "put", collection: "inventory", id, expectedRevision: prior?.revision ?? 0,
      value: { __QUANTITY_FIELD__: quantity } };
    return __GRANT_RESULT__;
`;

export function paymentProduction(behavior = "correct", product = CATALOG, grantUnits = 1, durable = false) {
  return SOURCE
    .replace("__APPLY_PAYMENT__", durable ? DURABLE_GRANT : LEGACY_GRANT)
    .replace("__PRODUCT__", JSON.stringify(product))
    .replaceAll("__UNITS__", String(grantUnits))
    .replace("__QUANTITY_FIELD__", behavior === "wrong-product-grant" ? "otherQuantity" : "quantity")
    .replace("__GRANT_RESULT__", behavior === "forged-grant"
      ? '{ eventId: event.eventId, orderId: event.orderId, items: [{ collection: "inventory", id, revision: 1, deleted: false }] }'
      : "platform.data.commitPaymentGrant({ payment: event, mutations: [mutation] })")
    .replace("__REQUEST_ID__", behavior === "wrong-retry" ? "candidate" : "state.requests[intent.intentId]")
    .replace("__EARLY_GRANT__", earlyGrant(behavior))
    .replace("__CANCEL__", behavior === "wrong-cancel" ? "function cancel(intent) { return submit(intent); }" : "function cancel() {}")
    .replace("__EPHEMERAL__", behavior === "nonpersistent" ? "const applied = [];" : "")
    .replace("__RECOVERY_GUARD__", behavior === "wrong-recovery" ? "if (value.blocked) return value;" : "")
    .replace("__WRITE_ERROR__", behavior === "wrong-recovery"
      ? '.catch(async error => { await storage.update("game", prior => ({ ...prior, blocked: true })); throw error; })' : "")
    .replace("__ORDER_GUARD__", behavior === "wrong-order" ? "if (event.eventId !== event.orderId) return value;"
      : "if (!Object.values(value.requests).includes(event.orderId) || event.eventId !== event.orderId) return value;")
    .replace("__DUPLICATE__", behavior === "duplicate" ? ""
      : `if (${behavior === "nonpersistent" ? "applied" : "value.applied"}.includes(event.eventId)) return value;`)
    .replace("__PERSIST_ID__", inWriteRecord(behavior))
    .replace("__AFTER_WRITE__", behavior === "nonpersistent" ? "applied.push(event.eventId);" : "");
}

function inWriteRecord(behavior) {
  if (behavior === "nonpersistent") return "";
  return "value.applied.push(event.eventId);";
}

function earlyGrant(behavior) {
  const status = { "wrong-posted": "POSTED", "wrong-pending": "PROCESSING" }[behavior];
  return status ? `if (result.status === "${status}") await storage.update("game", prior => grant(prior ?? empty()));` : "";
}

export function fixture(t, { cli = CLI, behavior, product, grantUnits, durable = false,
  quality = { capabilities: ["purchases"], scenarios: ["payments"] } } = {}) {
  const root = mkdtempSync(join(tmpdir(), "randseed-payment-evidence-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function save(file, value) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  }
  const declared = { ...(durable ? GRANT_DESCRIPTOR : PAYMENT_DESCRIPTOR), ...(product && { product }), ...(grantUnits && { grantUnits }) };
  if (quality) save("randseed.quality.json", { version: 1, ...quality });
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<!doctype html><html><head><title>Fixture</title></head><body></body></html>");
  save(PRODUCTION, paymentProduction(behavior, product, grantUnits, durable));
  save("test/randseed/payments.test.mjs", `export default ${JSON.stringify(declared, null, 2)};\n`);
  save("test/randseed/assets.test.mjs", "export default ({ assert }) => assert.ok(true);\n");
  return { root, save, commit() {
    git("init", "--quiet");
    git("add", "--all");
    git("commit", "--quiet", "-m", "Trusted offline payment fixture");
  }, preflight(exit, ...flags) {
    const result = spawnSync(process.execPath, [cli, "preflight", "--json", ...flags], {
      cwd: root, encoding: "utf8", timeout: 30_000,
    });
    assert.ifError(result.error);
    assert.equal(result.stdout.length > 0, true, result.stderr);
    assert.equal(result.status, exit, result.stdout);
    assert.equal(result.stderr, "");
    return JSON.parse(result.stdout);
  } };
}
