import { isDeepStrictEqual } from "node:util";

const MAX_PUTS = 25;
const MAX_DOCUMENT_BYTES = 64 * 1024;
const MAX_WRITE_BYTES = 512 * 1024;
const COLLECTION = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const DOCUMENT_ID = /^[A-Za-z0-9._:-]{1,256}$/;

function record(value) {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

function key(collection, id) {
  return `${collection}:${id}`;
}

function owns(id, value, userId) {
  return Object.hasOwn(value, "userId") ? value.userId === userId : id === userId;
}

function storedField(value) {
  return typeof value === "string" || typeof value === "boolean" || (typeof value === "number"
    && Number.isFinite(value) && !Object.is(value, -0) && (!Number.isInteger(value) || Number.isSafeInteger(value)));
}

function validPut(put, userId) {
  return record(put) && Object.keys(put).length === 5 && put.op === "put"
    && typeof put.collection === "string" && COLLECTION.test(put.collection) && !put.collection.startsWith("platform_")
    && typeof put.id === "string" && DOCUMENT_ID.test(put.id)
    && Number.isSafeInteger(put.expectedRevision) && put.expectedRevision >= 0
    && record(put.value) && owns(put.id, put.value, userId)
    && Object.keys(put.value).some(field => field !== "userId") && Object.values(put.value).every(storedField);
}

function syntheticError(code) {
  return Object.assign(new Error("Synthetic payment grant rejected."), { code });
}

function validatePuts(mutations, payment) {
  if (!Array.isArray(mutations) || mutations.length < 1 || mutations.length > MAX_PUTS) {
    throw syntheticError("INVALID_INPUT");
  }
  const puts = [...mutations];
  if (!puts.every(put => validPut(put, payment.userId)) || new Set(puts.map(put => key(put.collection, put.id))).size !== puts.length) {
    throw syntheticError("INVALID_INPUT");
  }
  const envelope = { protocolVersion: 1, request: { payment, mutations: puts } };
  if (puts.some(put => Buffer.byteLength(JSON.stringify(put.value)) > MAX_DOCUMENT_BYTES)
    || Buffer.byteLength(JSON.stringify(envelope)) > MAX_WRITE_BYTES) throw syntheticError("DATA_PAYLOAD_TOO_LARGE");
  return structuredClone(puts);
}

function businessFields(value = {}) {
  const { userId, ...fields } = value;
  return fields;
}

function prepareWrite(records, put, userId) {
  const { collection, id, value, expectedRevision } = put;
  const target = key(collection, id);
  const previous = records.get(target);
  if ((previous?.revision ?? 0) !== expectedRevision || expectedRevision === Number.MAX_SAFE_INTEGER) {
    throw syntheticError("DATA_REVISION_CONFLICT");
  }
  if (previous && !owns(id, previous.value, userId)) throw syntheticError("INVALID_SCOPE");
  const changed = !isDeepStrictEqual(businessFields(previous?.value), businessFields(value));
  const item = { collection, id, revision: expectedRevision + 1, deleted: false };
  return { target, item, changed, document: { id, value, revision: item.revision, deleted: false } };
}

/** Owns the evidence outside the game's public fixture collaborators. */
export function createPaymentGrantStore(scope) {
  const records = new Map();
  const claims = new Map();
  let failure;

  function authorize(payment) {
    const existing = claims.get(payment.eventId);
    if (payment.gameId !== scope.gameId || payment.roomId !== scope.roomId || payment.userId !== scope.userId
      || payment.eventId !== payment.orderId || (existing && !isDeepStrictEqual(existing.payment, payment))) {
      throw syntheticError("INVALID_SCOPE");
    }
    if (!existing) claims.set(payment.eventId, { payment: structuredClone(payment), receipt: undefined });
  }

  function claimFor(request) {
    if (!record(request) || Object.keys(request).length !== 2 || !record(request.payment)) {
      throw syntheticError("INVALID_INPUT");
    }
    const claim = claims.get(request.payment.eventId);
    if (!claim || !isDeepStrictEqual(claim.payment, request.payment)) throw syntheticError("INVALID_SCOPE");
    return claim;
  }

  async function commitPaymentGrant(request) {
    const claim = claimFor(request);
    const puts = validatePuts(request.mutations, claim.payment);
    if (claim.receipt) return structuredClone(claim.receipt);
    const writes = puts.map(put => prepareWrite(records, put, claim.payment.userId));
    if (!writes.some(write => write.changed)) throw syntheticError("INVALID_INPUT");
    const injected = failure;
    failure = undefined;
    if (injected === "rollback") throw syntheticError("GAME_DATA_UNAVAILABLE");

    const { eventId, orderId } = claim.payment;
    const receipt = { eventId, orderId, items: writes.map(write => write.item) };
    for (const { target, document } of writes) records.set(target, document);
    claim.receipt = receipt;
    if (injected === "lost-reply") throw new TypeError("Synthetic payment grant response was lost.");
    return structuredClone(receipt);
  }

  async function get(collection, id) {
    return structuredClone(records.get(key(collection, id)) ?? null);
  }

  return {
    api: Object.freeze({ get, commitPaymentGrant }),
    authorize,
    get,
    receipt: eventId => structuredClone(claims.get(eventId)?.receipt),
    failNextWrite: () => { failure = "rollback"; },
    loseNextReply: () => { failure = "lost-reply"; },
  };
}
