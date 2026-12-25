const MAX_ATOMIC_AMOUNT = 18_446_744_073_709_551_615n;
const PAYMENT_TEXT_ENCODER = new TextEncoder();
export const CONTROL_CHARACTERS = /\p{Cc}/u;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}

export function isPaymentEventUuid(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 32) return /^[0-9a-f]{32}$/iu.test(value);
  if (value.startsWith("urn:uuid:")) return isUuid(value.slice(9));
  if (value.startsWith("{") && value.endsWith("}")) return isUuid(value.slice(1, -1));
  return isUuid(value);
}

export function isPaymentIdentifier(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 128
    && value.trim().length > 0
    && PAYMENT_TEXT_ENCODER.encode(value).byteLength <= 128
    && !CONTROL_CHARACTERS.test(value);
}

export function isPaymentItemId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

export function isPaymentItemName(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 320
    && value.trim().length > 0
    && [...value].length <= 160
    && !CONTROL_CHARACTERS.test(value);
}

export function isPositiveAtomicAmount(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 20 || !/^[1-9][0-9]*$/u.test(value)) return false;
  try {
    return BigInt(value) <= MAX_ATOMIC_AMOUNT;
  } catch {
    return false;
  }
}
