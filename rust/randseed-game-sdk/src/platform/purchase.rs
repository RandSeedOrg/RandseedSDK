use super::PlatformClient;
use crate::errors::SdkError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const MAX_PURCHASE_USER_MESSAGE_LENGTH: usize = 500;

/// Server-authored in-game purchase request.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InGamePurchaseRequest {
    /// Stable UUID reused for retries of the same purchase.
    pub request_id: String,
    /// Room-scoped player ID; the room host verifies membership and identity.
    pub player_id: String,
    /// Stable game-authored product identifier.
    pub item_id: String,
    /// Player-facing product name.
    pub name: String,
    /// Account currency: `gcoin` or `bonus`.
    pub currency: String,
    /// Positive canonical uint64 amount in atomic units.
    pub amount_atomic: String,
}

/// Result of submitting a purchase to the room host.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InGamePurchaseResponse {
    /// Idempotency key echoed by the platform.
    pub request_id: String,
    /// Current payment state, normally `PROCESSING` or `POSTED`.
    pub status: String,
    /// Stable platform result code, when present.
    pub code: Option<String>,
    /// Platform-authored, player-safe reason suitable for display.
    pub user_message: Option<String>,
    /// Game associated with a posted payment receipt.
    pub game_id: Option<String>,
    /// Account transaction ID for a posted payment receipt.
    pub transaction_id: Option<String>,
    /// Payment currency for a posted payment receipt.
    pub currency: Option<String>,
    /// Gross amount in atomic units.
    pub gross_atomic: Option<String>,
    /// Fee amount in atomic units.
    pub fee_atomic: Option<String>,
    /// Net amount in atomic units.
    pub net_atomic: Option<String>,
    /// Account transaction timestamp in Unix milliseconds.
    pub created_at_ms: Option<u64>,
    /// Payment ledger business state, when available.
    pub business_state: Option<String>,
    /// Reconciliation condition, when present.
    pub condition: Option<String>,
    /// Creator handoff state, when present.
    pub handoff_state: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InGamePurchaseEnvelope {
    success: bool,
    data: Option<InGamePurchaseResponse>,
    code: Option<String>,
    message: Option<String>,
    user_message: Option<String>,
    #[serde(flatten)]
    extra_fields: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InGamePurchaseErrorEnvelope {
    success: Option<bool>,
    code: Option<String>,
    message: Option<String>,
    user_message: Option<String>,
}

impl PlatformClient {
    /// Submit a purchase; the room host verifies the player and derives identity.
    pub async fn purchase(
        &self,
        request: InGamePurchaseRequest,
    ) -> Result<InGamePurchaseResponse, SdkError> {
        validate_in_game_purchase(&request)?;

        let (status, is_success, body) = send_purchase_request(self, &request).await?;
        if !is_success {
            return Err(purchase_error_from_body(status, &body));
        }

        parse_success_purchase_response(status, &body, &request.request_id)
    }
}

async fn send_purchase_request(
    client: &PlatformClient,
    request: &InGamePurchaseRequest,
) -> Result<(u16, bool, Vec<u8>), SdkError> {
    let url = client.resolve_url("platform.payments", "/purchase");
    let response = client.client.post(&url).json(request).send().await?;
    let status = response.status().as_u16();
    let is_success = response.status().is_success();
    let body = response.bytes().await?.to_vec();
    Ok((status, is_success, body))
}

fn parse_success_purchase_response(
    status: u16,
    body: &[u8],
    request_id: &str,
) -> Result<InGamePurchaseResponse, SdkError> {
    let envelope: InGamePurchaseEnvelope = serde_json::from_slice(body)?;
    if envelope
        .extra_fields
        .keys()
        .any(|field| field.to_ascii_lowercase().contains("principal"))
    {
        return Err(SdkError::Serialization("Principal field".into()));
    }
    if !envelope.success {
        return Err(platform_purchase_error(
            status,
            envelope.code.as_deref(),
            envelope
                .user_message
                .as_deref()
                .or(envelope.message.as_deref()),
        ));
    }
    let Some(mut result) = envelope.data else {
        return Err(SdkError::Serialization("Missing purchase data".into()));
    };
    if result.request_id != request_id || result.status.trim().is_empty() {
        return Err(SdkError::Serialization("Purchase response mismatch".into()));
    }
    if result
        .currency
        .as_deref()
        .is_some_and(|currency| !matches!(currency, "gcoin" | "bonus"))
    {
        return Err(SdkError::Serialization(
            "Purchase response currency is invalid".into(),
        ));
    }
    if result
        .code
        .as_deref()
        .is_some_and(|code| !is_safe_purchase_error_code(code))
        || result
            .user_message
            .as_deref()
            .is_some_and(|message| !is_safe_purchase_user_message(message))
    {
        return Err(SdkError::Serialization(
            "Purchase response error details are invalid".into(),
        ));
    }
    if result.user_message.is_none() {
        result.user_message =
            Some(default_purchase_result_message(&result.status, result.code.as_deref()).into());
    }
    Ok(result)
}

fn validate_in_game_purchase(request: &InGamePurchaseRequest) -> Result<(), SdkError> {
    if !is_uuid(&request.request_id) {
        return Err(SdkError::Validation(
            "In-game purchase requestId must be a UUID".into(),
        ));
    }
    if request.player_id.trim().is_empty()
        || request.player_id.len() > 128
        || request.player_id.chars().any(char::is_control)
    {
        return Err(SdkError::Validation(
            "In-game purchase playerId is invalid".into(),
        ));
    }
    if !is_item_id(&request.item_id) {
        return Err(SdkError::Validation(
            "In-game purchase itemId is invalid".into(),
        ));
    }
    if request.name.trim().is_empty()
        || request.name.chars().count() > 160
        || request.name.chars().any(char::is_control)
    {
        return Err(SdkError::Validation(
            "In-game purchase name is invalid".into(),
        ));
    }
    if !matches!(request.currency.as_str(), "gcoin" | "bonus") {
        return Err(SdkError::Validation(
            "In-game purchase currency is invalid".into(),
        ));
    }
    if !is_positive_atomic(&request.amount_atomic) {
        return Err(SdkError::Validation(
            "In-game purchase amountAtomic must be a positive canonical integer".into(),
        ));
    }
    Ok(())
}

fn purchase_error_from_body(status: u16, body: &[u8]) -> SdkError {
    let envelope = serde_json::from_slice::<InGamePurchaseErrorEnvelope>(body)
        .ok()
        .filter(|value| value.success == Some(false));
    platform_purchase_error(
        status,
        envelope.as_ref().and_then(|value| value.code.as_deref()),
        envelope
            .as_ref()
            .and_then(|value| value.user_message.as_deref().or(value.message.as_deref())),
    )
}

fn platform_purchase_error(
    http_status: u16,
    code: Option<&str>,
    user_message: Option<&str>,
) -> SdkError {
    let code = code
        .filter(|value| is_safe_purchase_error_code(value))
        .map(str::to_owned);
    let user_message = user_message
        .filter(|value| is_safe_purchase_user_message(value))
        .map(str::to_owned)
        .unwrap_or_else(|| {
            default_purchase_error_message(code.as_deref(), http_status).to_string()
        });
    SdkError::PlatformPurchase {
        http_status,
        code,
        user_message: Some(user_message),
    }
}

fn default_purchase_result_message(status: &str, code: Option<&str>) -> &'static str {
    match (status, code) {
        ("DECLINED_NO_DEBIT", Some("INSUFFICIENT_BALANCE")) => {
            "Your balance is too low to complete this purchase."
        }
        ("PROCESSING", _) => "Purchase submitted. Payment is being confirmed.",
        ("POSTED", _) => "Payment confirmed. Your item is being delivered.",
        ("DECLINED_NO_DEBIT", _) => "Payment was not completed. You were not charged.",
        ("TIMED_OUT", _) => "Payment confirmation timed out. Your payment may still have been charged. Check this order before trying again.",
        ("PAYMENT_RESULT_UNRESOLVED", _) => "We couldn't confirm your payment yet. Check this order before trying again.",
        ("ACCOUNT_ASSOCIATION_CONFLICT", _) => "We couldn't verify this payment. Contact support before trying again.",
        _ => "Purchase status is unavailable. Check this order before trying again.",
    }
}

fn default_purchase_error_message(code: Option<&str>, http_status: u16) -> &'static str {
    match code {
        Some("INVALID_INPUT" | "INVALID_REQUEST_ID" | "INVALID_PLAYER_ID" | "INVALID_ITEM_ID" | "INVALID_ITEM_NAME" | "INVALID_CURRENCY" | "INVALID_AMOUNT" | "UNSUPPORTED_MEDIA_TYPE") => {
            "This purchase request is invalid. Check the purchase details and try again."
        }
        Some("METHOD_NOT_ALLOWED") => "This purchase request could not be completed.",
        Some("PAYLOAD_TOO_LARGE") => "This purchase request is too large.",
        Some("PLAYER_NOT_IN_ROOM") => "Join the room before making this purchase.",
        Some("PLAYER_NOT_AUTHENTICATED") => {
            "An authenticated room player is required for purchases."
        }
        Some("PLAYER_IDENTITY_AMBIGUOUS" | "ROOM_PLAYER_ATTACHMENT_UNAVAILABLE") => {
            "We couldn't verify your room player. Reconnect and try again."
        }
        Some("CREATOR_ORDER_REJECTED") => {
            "Purchase details were rejected. Check the purchase details and try again."
        }
        Some("PLAYER_NOT_AUTHORIZED") => "The player is not authorized to purchase.",
        Some("GAME_NOT_FOUND") => "This game is not available for purchases.",
        Some("ORDER_CONFLICT") => {
            "This purchase request conflicts with an existing order. Check the original order before trying again."
        }
        Some("CREATOR_API_UNAVAILABLE" | "CREATOR_API_INVALID_RESPONSE") => {
            "We couldn't confirm your payment. Check this order before trying again."
        }
        Some("CREATOR_API_NOT_CONFIGURED") => {
            "Purchases are temporarily unavailable. Please try again later."
        }
        _ if http_status == 429 || http_status >= 500 => {
            "We couldn't confirm your payment. Check this order before trying again."
        }
        _ => {
            "This purchase request could not be completed. Check the purchase details and try again."
        }
    }
}

fn is_safe_purchase_error_code(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|first| first.is_ascii_uppercase())
        && value.len() <= 64
        && chars.all(|character| {
            character.is_ascii_uppercase() || character.is_ascii_digit() || character == '_'
        })
}

fn is_safe_purchase_user_message(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= MAX_PURCHASE_USER_MESSAGE_LENGTH
        && !value.chars().any(char::is_control)
}

fn is_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

fn is_item_id(value: &str) -> bool {
    let mut bytes = value.bytes();
    value.len() <= 128
        && bytes
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
        && bytes
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
}

fn is_positive_atomic(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with('0')
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && value.parse::<u64>().is_ok()
}

#[cfg(test)]
mod tests {
    use super::{default_purchase_error_message, default_purchase_result_message};
    use serde_json::Value;

    #[test]
    fn default_messages_match_the_shared_fixture() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../tests/fixtures/in-game-purchase-messages-v1.json"
        ))
        .unwrap();

        for (status, message) in fixture["resultMessages"].as_object().unwrap() {
            assert_eq!(
                default_purchase_result_message(status, None),
                message.as_str().unwrap()
            );
        }
        for (code, message) in fixture["declinedMessages"].as_object().unwrap() {
            assert_eq!(
                default_purchase_result_message("DECLINED_NO_DEBIT", Some(code)),
                message.as_str().unwrap()
            );
        }
        for (code, message) in fixture["errorMessages"].as_object().unwrap() {
            assert_eq!(
                default_purchase_error_message(Some(code), 403),
                message.as_str().unwrap()
            );
        }
        assert_eq!(
            default_purchase_result_message("FUTURE_STATUS", None),
            fixture["fallbackMessages"]["unknownStatus"]
                .as_str()
                .unwrap()
        );
        assert_eq!(
            default_purchase_error_message(None, 503),
            fixture["fallbackMessages"]["uncertainHttpError"]
                .as_str()
                .unwrap()
        );
        assert_eq!(
            default_purchase_error_message(None, 400),
            fixture["fallbackMessages"]["rejectedHttpError"]
                .as_str()
                .unwrap()
        );
    }
}
