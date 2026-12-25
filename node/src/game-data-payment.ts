import type { GameDataPutMutation } from "./game-data.js";
import { readPaymentFulfilledEvent, type PaymentFulfilledEvent } from "./payment-fulfillment.js";

/** Required request when committing an authorized payment grant on a compatible host. */
export interface GameDataPaymentGrantRequest<T extends object = object> {
  /** Required immutable fulfillment event from the trusted Room command. */
  payment: Readonly<PaymentFulfilledEvent>;
  /** Required 1–25 unique recipient-owned puts with current revisions and flat scalar values. */
  mutations: readonly GameDataPutMutation<T>[];
}

/** Required result item for one document included in the original committed grant. */
export interface GameDataPaymentGrantItem {
  /** Required collection that was written. */
  collection: string;
  /** Required original document ID. */
  id: string;
  /** Required revision committed by this grant. Read Game Data for the current revision. */
  revision: number;
  /** Required false value because the grant contains puts only. */
  deleted: false;
}

/** Required receipt of a new commit or an exact payment replay on a compatible host. */
export interface GameDataPaymentGrantReceipt {
  /** Required exact fulfillment event UUID, as initially received. */
  eventId: string;
  /** Required original order UUID matching eventId under this protocol. */
  orderId: string;
  /** Required original committed puts, including when replay submits recomputed values. */
  items: GameDataPaymentGrantItem[];
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function target(value: Record<string, unknown>): boolean {
  return typeof value.collection === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value.collection)
    && !value.collection.startsWith("platform_")
    && typeof value.id === "string" && /^[A-Za-z0-9._:-]{1,256}$/.test(value.id);
}

function boundedRevision(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function validPut(value: unknown, userId: string): boolean {
  if (!record(value) || Object.keys(value).length !== 5 || value.op !== "put" || !target(value)
    || !boundedRevision(value.expectedRevision, 0) || !record(value.value)) return false;
  if (!Object.keys(value.value).some(field => field !== "userId")
    || !Object.values(value.value).every(field => ["string", "number", "boolean"].includes(typeof field))) return false;
  if (Object.hasOwn(value.value, "userId")) return value.value.userId === userId;
  return value.id === userId;
}

function distinctTargets(values: readonly { collection: string; id: string }[]): boolean {
  return new Set(values.map(({ collection, id }) => `${collection}:${id}`)).size === values.length;
}

export function readPaymentGrantRequest<T extends object>(input: GameDataPaymentGrantRequest<T>): GameDataPaymentGrantRequest<T> {
  const payment = record(input) && Object.keys(input).length === 2 && readPaymentFulfilledEvent(input.payment);
  if (!payment || !Array.isArray(input.mutations) || input.mutations.length < 1 || input.mutations.length > 25) {
    throw new TypeError("A valid payment and 1 to 25 recipient-owned puts are required.");
  }
  const mutations = [...input.mutations];
  if (!mutations.every(mutation => validPut(mutation, payment.userId)) || !distinctTargets(mutations)) {
    throw new TypeError("Payment grant puts must be valid, recipient-owned and unique.");
  }
  return { payment, mutations };
}

function receiptItem(value: unknown): value is GameDataPaymentGrantItem {
  return record(value) && Object.keys(value).length === 4 && target(value)
    && boundedRevision(value.revision, 1) && value.deleted === false;
}

export function readPaymentGrantReceipt(value: unknown, payment: Readonly<PaymentFulfilledEvent>): GameDataPaymentGrantReceipt | undefined {
  if (!record(value) || Object.keys(value).length !== 3 || value.eventId !== payment.eventId
    || value.orderId !== payment.orderId || !Array.isArray(value.items)
    || value.items.length < 1 || value.items.length > 25) return undefined;
  const items: unknown[] = [...value.items];
  if (!items.every(receiptItem) || !distinctTargets(items)) return undefined;
  return { eventId: payment.eventId, orderId: payment.orderId, items };
}
