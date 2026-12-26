import { isDeepStrictEqual } from "node:util";
import { createPaymentGrantStore } from "./quality-payment-grant.mjs";

const SCOPE = Object.freeze({
  gameId: "game-payments-smoke",
  roomId: "a".repeat(64),
  userId: "player-purchase-1",
  playerId: "player-purchase-1",
});
const TIME = 1_735_084_800_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATIONS = ["submit", "retry", "cancel", "onCommand"];

export class MissingPaymentEvidence extends Error {}

function storageFixture() {
  const records = new Map();
  let tail = Promise.resolve();
  let failWrite = false;
  const operations = {
    async read(key) {
      await tail;
      return structuredClone(records.get(key));
    },
    update(key, apply) {
      const write = tail.then(async () => {
        const next = await apply(structuredClone(records.get(key)));
        if (failWrite) {
          failWrite = false;
          throw new Error("Synthetic inventory write failure.");
        }
        records.set(key, structuredClone(next));
        return structuredClone(next);
      });
      tail = write.catch(() => {});
      return write;
    },
  };
  return { operations: Object.freeze(operations), failNextWrite: () => { failWrite = true; } };
}

function expectedRequest(product, request) {
  const fields = { ...product, playerId: SCOPE.playerId, requestId: request?.requestId };
  return typeof request?.requestId === "string" && UUID.test(request.requestId) && isDeepStrictEqual(request, fields);
}

function transportFixture(product) {
  const requests = [];
  const responses = [];
  const posted = new Set();
  let invalid = false;
  const platform = Object.freeze({
    async purchase(request) {
      requests.push(structuredClone(request));
      if (!expectedRequest(product, request) || !responses.length) {
        invalid = true;
        throw new Error("Unexpected synthetic purchase request.");
      }
      const response = responses.shift();
      if (response === "transport-error") throw new Error("Synthetic payment transport timeout.");
      const receipt = { requestId: request.requestId, status: response, userMessage: "Synthetic purchase response." };
      if (response === "DECLINED_NO_DEBIT") receipt.code = "INSUFFICIENT_BALANCE";
      if (response === "POSTED") {
        posted.add(request.requestId);
        Object.assign(receipt, {
          gameId: SCOPE.gameId, transactionId: "synthetic-transaction", currency: product.currency,
          grossAtomic: product.amountAtomic, feeAtomic: "0", netAtomic: product.amountAtomic, createdAtMs: TIME,
        });
      }
      return receipt;
    },
  });
  return { requests, responses, posted, platform, invalid: () => invalid };
}

function projectionPart(part, product) {
  if (part === "$playerId") return SCOPE.playerId;
  return part === "$itemId" ? product.itemId : part;
}

function projectedQuantity(value, inventory, product) {
  for (const part of inventory.path) {
    const key = projectionPart(part, product);
    value = value != null && Object.hasOwn(value, key) ? value[key] : undefined;
  }
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || value < 0) throw new MissingPaymentEvidence();
  return value;
}

function fulfillment(product, requestId, override = {}) {
  return {
    type: "PAYMENT_FULFILLED",
    issuer: "PLATFORM_PAYMENT_OUTBOX",
    timestamp: TIME,
    data: {
      eventId: requestId, orderId: requestId, gameId: SCOPE.gameId, roomId: SCOPE.roomId, userId: SCOPE.userId,
      sku: product.itemId, itemName: product.name, currency: product.currency, amount: product.amountAtomic,
      timestamp: TIME, ...override,
    },
  };
}

export async function createPaymentDriver(binding) {
  const { product, inventory, grantUnits } = binding;
  const storage = storageFixture();
  const transport = transportFixture(product);
  const grants = inventory.collection ? createPaymentGrantStore(SCOPE) : undefined;
  const platform = grants ? Object.freeze({ ...transport.platform, data: grants.api }) : transport.platform;
  const context = Object.freeze({ platform, storage: storage.operations, scope: SCOPE });
  let game;

  async function restart() {
    let next;
    try {
      next = await binding.create(context);
    } catch {
      throw new MissingPaymentEvidence();
    }
    if (!next || game === next || OPERATIONS.some(name => typeof next[name] !== "function")) {
      throw new MissingPaymentEvidence();
    }
    game = next;
  }

  async function quantity() {
    const value = grants
      ? (await grants.get(inventory.collection, projectionPart(inventory.id, product)))?.value
      : await storage.operations.read(projectionPart(inventory.key, product));
    return projectedQuantity(value, inventory, product);
  }

  await restart();
  return {
    intent: Object.freeze({ intentId: "fixture-purchase-1", playerId: SCOPE.playerId, itemId: product.itemId }),
    grantUnits,
    itemId: product.itemId,
    amountAtomic: product.amountAtomic,
    currency: product.currency,
    requests: transport.requests,
    pendingResponses: transport.responses,
    invalidRequest: transport.invalid,
    respond: status => { transport.responses.push(status); },
    quantity,
    durable: grants !== undefined,
    proof: () => grants?.receipt(transport.requests.at(-1)?.requestId),
    submit: intent => game.submit(intent),
    retry: intent => game.retry(intent),
    cancel: intent => game.cancel(intent),
    fulfill(override) {
      const request = transport.requests.at(-1);
      if (!expectedRequest(product, request)) throw new MissingPaymentEvidence();
      if (grants && transport.posted.has(request.requestId)) grants.authorize(fulfillment(product, request.requestId).data);
      return game.onCommand(fulfillment(product, request.requestId, override));
    },
    failNextWrite: grants?.failNextWrite ?? storage.failNextWrite,
    loseNextReply: grants?.loseNextReply,
    restart,
  };
}
