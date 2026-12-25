import { SdkProtocolError } from "./errors.js";
import {
  isPaymentEventUuid, isPaymentIdentifier, isPaymentItemId, isPaymentItemName, isPositiveAtomicAmount,
} from "./payment-fields.js";
import type { GameCommand } from "./types.js";

/** Required wire values when handling trusted v1 payment fulfillment. */
export interface PaymentFulfilledEvent {
  /** Required durable deduplication key. Preserve its exact bytes on replay. */
  eventId: string;
  /** Required frozen order ID. It equals eventId on the v1 wire. */
  orderId: string;
  /** Required game scope bound by the host. */
  gameId: string;
  /** Required Room scope bound by the host. */
  roomId: string;
  /** Required Room-scoped player ID. It is not an Account principal. */
  userId: string;
  /** Required game-authored product ID. */
  sku: string;
  /** Required frozen player-facing product name. */
  itemName: string;
  /** Required currency on the posted order. */
  currency: "gcoin" | "bonus";
  /** Required positive uint64 decimal string in six-decimal atomic units. */
  amount: string;
  /** Required purchase completion time captured by the fulfillment outbox in Unix milliseconds. */
  timestamp: number;
}

const FIELDS = new Set([
  "eventId", "orderId", "gameId", "roomId", "userId", "sku", "itemName", "currency", "amount", "timestamp",
]);

function positiveTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isPayload(data: unknown): data is Record<string, unknown> {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return false;
  const keys = Object.keys(data);
  return keys.length === FIELDS.size && keys.every(key => FIELDS.has(key));
}

export function readPaymentFulfilledEvent(data: unknown): PaymentFulfilledEvent | undefined {
  if (!isPayload(data)) return undefined;
  const { eventId, orderId, gameId, roomId, userId, sku, itemName, currency, amount, timestamp } = data;
  if (
    !isPaymentEventUuid(eventId) || eventId !== orderId
    || !isPaymentIdentifier(gameId) || !isPaymentIdentifier(roomId) || !isPaymentIdentifier(userId)
    || !isPaymentItemId(sku) || !isPaymentItemName(itemName)
    || (currency !== "gcoin" && currency !== "bonus") || !isPositiveAtomicAmount(amount)
    || !positiveTimestamp(timestamp)
  ) {
    return undefined;
  }
  return { eventId, orderId, gameId, roomId, userId, sku, itemName, currency, amount, timestamp };
}

/**
 * Optional helper for a game's authenticated host command handler.
 * An unrelated command returns undefined. A malformed payment command throws
 * INVALID_REQUEST. The issuer field does not authenticate the command.
 * The game must verify the scope and authorized intent before an atomic grant.
 */
export function decodePaymentFulfilledCommand(command: GameCommand): PaymentFulfilledEvent | undefined {
  if (command.type !== "PAYMENT_FULFILLED") return undefined;
  const event = readPaymentFulfilledEvent(command.data);
  if (!event || command.issuer !== "PLATFORM_PAYMENT_OUTBOX" || !positiveTimestamp(command.timestamp)) {
    throw new SdkProtocolError("INVALID_REQUEST", "Payment fulfillment command is invalid.");
  }
  return event;
}
