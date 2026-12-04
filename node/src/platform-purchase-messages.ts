const RESULT_MESSAGES: Record<string, string> = {
  PROCESSING: "Purchase submitted. Payment is being confirmed.",
  POSTED: "Payment confirmed. Your item is being delivered.",
  DECLINED_NO_DEBIT: "Payment was not completed. You were not charged.",
  TIMED_OUT: "Payment confirmation timed out. Your payment may still have been charged. Check this order before trying again.",
  PAYMENT_RESULT_UNRESOLVED: "We couldn't confirm your payment yet. Check this order before trying again.",
  ACCOUNT_ASSOCIATION_CONFLICT: "We couldn't verify this payment. Contact support before trying again.",
};

const DECLINED_MESSAGES: Record<string, string> = {
  INSUFFICIENT_BALANCE: "Your balance is too low to complete this purchase.",
};

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_INPUT: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_REQUEST_ID: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_PLAYER_ID: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_ITEM_ID: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_ITEM_NAME: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_CURRENCY: "This purchase request is invalid. Check the purchase details and try again.",
  INVALID_AMOUNT: "This purchase request is invalid. Check the purchase details and try again.",
  METHOD_NOT_ALLOWED: "This purchase request could not be completed.",
  UNSUPPORTED_MEDIA_TYPE: "This purchase request is invalid. Check the purchase details and try again.",
  PAYLOAD_TOO_LARGE: "This purchase request is too large.",
  PLAYER_NOT_IN_ROOM: "Join the room before making this purchase.",
  PLAYER_NOT_AUTHENTICATED: "An authenticated room player is required for purchases.",
  PLAYER_IDENTITY_AMBIGUOUS: "We couldn't verify your room player. Reconnect and try again.",
  ROOM_PLAYER_ATTACHMENT_UNAVAILABLE: "We couldn't verify your room player. Reconnect and try again.",
  CREATOR_ORDER_REJECTED: "Purchase details were rejected. Check the purchase details and try again.",
  PLAYER_NOT_AUTHORIZED: "The player is not authorized to purchase.",
  GAME_NOT_FOUND: "This game is not available for purchases.",
  ORDER_CONFLICT: "This purchase request conflicts with an existing order. Check the original order before trying again.",
  CREATOR_API_UNAVAILABLE: "We couldn't confirm your payment. Check this order before trying again.",
  CREATOR_API_NOT_CONFIGURED: "Purchases are temporarily unavailable. Please try again later.",
  CREATOR_API_INVALID_RESPONSE: "We couldn't confirm your payment. Check this order before trying again.",
};

const UNKNOWN_STATUS_MESSAGE = "Purchase status is unavailable. Check this order before trying again.";
const UNCERTAIN_HTTP_MESSAGE = "We couldn't confirm your payment. Check this order before trying again.";
const REJECTED_HTTP_MESSAGE = "This purchase request could not be completed. Check the purchase details and try again.";

export function defaultPurchaseResultMessage(status: string, code?: string): string {
  if (status === "DECLINED_NO_DEBIT" && code && DECLINED_MESSAGES[code]) {
    return DECLINED_MESSAGES[code];
  }
  return RESULT_MESSAGES[status] ?? UNKNOWN_STATUS_MESSAGE;
}

export function defaultPurchaseErrorMessage(code: string | undefined, httpStatus: number): string {
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  return httpStatus === 429 || httpStatus >= 500
    ? UNCERTAIN_HTTP_MESSAGE
    : REJECTED_HTTP_MESSAGE;
}
