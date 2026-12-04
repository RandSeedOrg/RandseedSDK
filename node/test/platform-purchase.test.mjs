import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PlatformClient, PlatformPurchaseError } from "../dist/index.js";

const requestId = "9d04c330-532d-4c44-92f8-07e5f426aa70";
const messageFixture = JSON.parse(readFileSync(
  new URL("../../protocol/fixtures/in-game-purchase-messages-v1.json", import.meta.url),
  "utf8",
));
const rustMessageFixture = JSON.parse(readFileSync(
  new URL("../../rust/randseed-game-sdk/tests/fixtures/in-game-purchase-messages-v1.json", import.meta.url),
  "utf8",
));

function purchaseRequest(overrides = {}) {
  return {
    requestId,
    playerId: "player-123",
    itemId: "health-potion",
    name: "Health Potion",
    currency: "gcoin",
    amountAtomic: "250000",
    ...overrides,
  };
}

function response(data, extra = {}) {
  return { success: true, data, ...extra };
}

function clientForEnvelope(envelope, { ok = true, status = 200 } = {}) {
  return new PlatformClient({
    fetch: async () => ({
      ok,
      status,
      json: async () => envelope,
      text: async () => JSON.stringify(envelope),
    }),
  });
}

test("Rust and Node purchase message fixtures stay aligned", () => {
  assert.deepEqual(rustMessageFixture, messageFixture);
});

test("purchase sends the exact room-scoped contract for both currencies and receipt states", async () => {
  const purchaseIds = [
    requestId,
    "75d958f8-8931-47d7-ab6d-27e6a9c6293f",
    "e7c110d1-e736-45c4-a6ca-0bb5d7b02f51",
    "ad9b7bf4-5683-48ae-b195-36a586b5b633",
  ];
  let purchaseIndex = 0;
  const client = new PlatformClient({
    vhostMap: { "platform.payments": "http://payments.test" },
    fetch: async (url, init) => {
      assert.equal(url, "http://payments.test/purchase");
      assert.equal(init.method, "POST");
      const body = JSON.parse(init.body);
      assert.deepEqual(Object.keys(body).sort(), [
        "amountAtomic", "currency", "itemId", "name", "playerId", "requestId",
      ]);
      const status = body.itemId.startsWith("posted-") ? "POSTED" : "PROCESSING";
      const data = { requestId: body.requestId, status };
      if (status === "POSTED") {
        Object.assign(data, {
          gameId: "game-1",
          transactionId: "42",
          currency: body.currency,
          grossAtomic: body.amountAtomic,
          feeAtomic: "12500",
          netAtomic: "237500",
          createdAtMs: 2000,
        });
      }
      return { ok: true, status: 200, json: async () => response(data) };
    },
  });

  for (const currency of ["gcoin", "bonus"]) {
    for (const status of ["PROCESSING", "POSTED"]) {
      const amountAtomic = currency === "bonus" && status === "PROCESSING"
        ? "18446744073709551615"
        : "250000";
      const input = purchaseRequest({
        requestId: purchaseIds[purchaseIndex++],
        currency,
        itemId: `${status.toLowerCase()}-${currency}`,
        amountAtomic,
      });
      const result = await client.purchase(input);
      assert.equal(result.requestId, input.requestId);
      assert.equal(result.status, status);
      if (status === "PROCESSING") {
        assert.equal(result.transactionId, undefined);
      }
      if (status === "POSTED") {
        assert.equal(result.currency, currency);
        assert.equal(result.transactionId, "42");
        assert.equal(result.grossAtomic, amountAtomic);
        assert.equal("fulfilled" in result, false);
      }
    }
  }
});

test("purchase preserves safe result codes and player-facing messages", async () => {
  const userMessage = "Your wallet balance is below the amount required for this purchase.";
  const client = new PlatformClient({
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => response({
        requestId,
        status: "DECLINED_NO_DEBIT",
        code: "INSUFFICIENT_BALANCE",
        userMessage,
      }),
    }),
  });

  const result = await client.purchase(purchaseRequest());
  assert.equal(result.status, "DECLINED_NO_DEBIT");
  assert.equal(result.code, "INSUFFICIENT_BALANCE");
  assert.equal(result.userMessage, userMessage);
});

test("purchase supplies shared SDK defaults for result statuses and declined reasons", async () => {
  for (const [status, userMessage] of Object.entries(messageFixture.resultMessages)) {
    const client = clientForEnvelope(
      response({ requestId, status }, { message: "操作成功" }),
    );
    const result = await client.purchase(purchaseRequest());
    assert.equal(result.status, status);
    assert.equal(result.userMessage, userMessage);
  }

  for (const [code, userMessage] of Object.entries(messageFixture.declinedMessages)) {
    const client = clientForEnvelope(response({
      requestId,
      status: "DECLINED_NO_DEBIT",
      code,
    }));
    const result = await client.purchase(purchaseRequest());
    assert.equal(result.userMessage, userMessage);
  }

  const unknownStatus = await clientForEnvelope(response({
    requestId,
    status: "FUTURE_STATUS",
  })).purchase(purchaseRequest());
  assert.equal(unknownStatus.userMessage, messageFixture.fallbackMessages.unknownStatus);
});

test("purchase errors retain the platform code and safe message, not raw error text", async () => {
  const userMessage = "The player is not authorized to purchase.";
  const client = new PlatformClient({
    fetch: async () => ({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({
        success: false,
        code: "PLAYER_NOT_AUTHORIZED",
        message: userMessage,
        error: "internal account response and trace",
      }),
    }),
  });

  await assert.rejects(client.purchase(purchaseRequest()), (error) => {
    assert.ok(error instanceof PlatformPurchaseError);
    assert.equal(error.httpStatus, 403);
    assert.equal(error.code, "PLAYER_NOT_AUTHORIZED");
    assert.equal(error.userMessage, userMessage);
    assert.equal(error.message, userMessage);
    assert.equal(error.message.includes("internal account"), false);
    assert.equal(error.retryable, false);
    return true;
  });
});

test("purchase errors supply shared SDK defaults for platform codes", async () => {
  for (const [code, userMessage] of Object.entries(messageFixture.errorMessages)) {
    const client = clientForEnvelope(
      { success: false, code },
      { ok: false, status: 403 },
    );
    await assert.rejects(client.purchase(purchaseRequest()), (error) => {
      assert.ok(error instanceof PlatformPurchaseError);
      assert.equal(error.code, code);
      assert.equal(error.userMessage, userMessage);
      return true;
    });
  }
});

test("purchase preserves a structured application error in a successful HTTP response", async () => {
  const userMessage = "The purchase request conflicts with an existing order.";
  const client = new PlatformClient({
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: false,
        code: "ORDER_CONFLICT",
        message: userMessage,
        error: "internal order details",
      }),
    }),
  });

  await assert.rejects(client.purchase(purchaseRequest()), (error) => {
    assert.ok(error instanceof PlatformPurchaseError);
    assert.equal(error.httpStatus, 200);
    assert.equal(error.code, "ORDER_CONFLICT");
    assert.equal(error.userMessage, userMessage);
    assert.equal(error.retryable, false);
    return true;
  });
});

test("purchase error omits malformed display fields and still reports the HTTP failure", async () => {
  const client = new PlatformClient({
    fetch: async () => ({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({
        success: false,
        code: "private account error",
        message: "Internal failure\ntrace",
        error: "do not expose",
      }),
    }),
  });

  await assert.rejects(client.purchase(purchaseRequest()), (error) => {
    assert.ok(error instanceof PlatformPurchaseError);
    assert.equal(error.httpStatus, 503);
    assert.equal(error.code, undefined);
    assert.equal(error.userMessage, messageFixture.fallbackMessages.uncertainHttpError);
    assert.equal(error.message.includes("do not expose"), false);
    assert.equal(error.retryable, true);
    return true;
  });
});

test("purchase keeps a safe code when the platform message is unsafe", async () => {
  const client = new PlatformClient({
    fetch: async () => ({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({
        success: false,
        code: "PLAYER_NOT_AUTHORIZED",
        message: "Internal failure\ntrace",
      }),
    }),
  });

  await assert.rejects(client.purchase(purchaseRequest()), (error) => {
    assert.ok(error instanceof PlatformPurchaseError);
    assert.equal(error.code, "PLAYER_NOT_AUTHORIZED");
    assert.equal(error.userMessage, messageFixture.errorMessages.PLAYER_NOT_AUTHORIZED);
    return true;
  });
});

test("purchase snapshots getter-valued fields once before validating and sending", async () => {
  const input = purchaseRequest();
  let amountReads = 0;
  Object.defineProperty(input, "amountAtomic", {
    enumerable: true,
    get() {
      amountReads += 1;
      return amountReads === 1 ? "250000" : "0";
    },
  });
  let sentAmount;
  const client = new PlatformClient({
    fetch: async (_url, init) => {
      sentAmount = JSON.parse(init.body).amountAtomic;
      return {
        ok: true,
        status: 200,
        json: async () => response({ requestId, status: "PROCESSING" }),
      };
    },
  });

  await client.purchase(input);
  assert.equal(amountReads, 1);
  assert.equal(sentAmount, "250000");
});

test("purchase rejects malformed or caller-expanded requests before dispatch", async () => {
  let dispatched = false;
  const client = new PlatformClient({
    fetch: async () => {
      dispatched = true;
      throw new Error("unexpected dispatch");
    },
  });
  const invalidCases = [
    [{ requestId: "not-a-uuid" }, /requestId/],
    [{ playerId: "  " }, /playerId/],
    [{ playerId: "p".repeat(129) }, /playerId/],
    [{ playerId: "player\u0000control" }, /playerId/],
    [{ playerId: "player\u0085control" }, /playerId/],
    [{ playerId: "é".repeat(65) }, /playerId/],
    [{ itemId: "bad item" }, /itemId/],
    [{ itemId: "x".repeat(129) }, /itemId/],
    [{ name: "bad\u0000name" }, /name/],
    [{ name: "bad\u0085name" }, /name/],
    [{ name: "x".repeat(161) }, /name/],
    [{ currency: "USD" }, /currency/],
    [{ amountAtomic: "0" }, /amountAtomic/],
    [{ amountAtomic: "0250000" }, /amountAtomic/],
    [{ amountAtomic: "18446744073709551616" }, /amountAtomic/],
    [{ amountAtomic: 250000 }, /amountAtomic/],
    [{ gameId: "caller-game" }, /unsupported fields/],
    [{ roomId: "caller-room" }, /unsupported fields/],
    [{ ownerId: "caller-owner" }, /unsupported fields/],
    [{ payerPrincipal: "private" }, /unsupported fields/],
  ];

  for (const [overrides, error] of invalidCases) {
    await assert.rejects(client.purchase(purchaseRequest(overrides)), error);
  }
  assert.equal(dispatched, false);
});

test("purchase treats null optional receipt strings as absent for TIMED_OUT", async () => {
  const client = new PlatformClient({
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => response({ requestId, status: "TIMED_OUT", condition: null }),
    }),
  });

  const result = await client.purchase(purchaseRequest());
  assert.equal(result.requestId, requestId);
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(result.condition, undefined);
  assert.equal("condition" in result, false);
});

test("purchase serializes only the validated request contract", async () => {
  const input = purchaseRequest();
  Object.defineProperty(input, "toJSON", {
    value: () => ({ ...purchaseRequest(), payerPrincipal: "private" }),
  });
  const client = new PlatformClient({
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.deepEqual(Object.keys(body).sort(), [
        "amountAtomic", "currency", "itemId", "name", "playerId", "requestId",
      ]);
      return {
        ok: true,
        status: 200,
        json: async () => response({ requestId, status: "PROCESSING" }),
      };
    },
  });

  assert.equal((await client.purchase(input)).status, "PROCESSING");
});

test("purchase rejects mismatched IDs and Principal data in the response", async () => {
  const request = purchaseRequest();
  for (const result of [
    response({ requestId: "75d958f8-8931-47d7-ab6d-27e6a9c6293f", status: "PROCESSING" }),
    response({ requestId, status: "PROCESSING", payerPrincipal: "private" }),
    response({ requestId, status: "DECLINED_NO_DEBIT", userMessage: "Internal failure\ntrace" }),
    response({ requestId, status: "DECLINED_NO_DEBIT", code: "private error" }),
    response({ requestId, status: "PROCESSING" }, { principalId: "private" }),
  ]) {
    const client = new PlatformClient({
      fetch: async () => ({ ok: true, status: 200, json: async () => result }),
    });
    await assert.rejects(client.purchase(request), /response is invalid/);
  }
});
