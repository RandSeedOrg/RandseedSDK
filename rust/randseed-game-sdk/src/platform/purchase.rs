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

        let url = self.resolve_url("platform.payments", "/purchase");
        let response = self.client.post(&url).json(&request).send().await?;
        let status = response.status().as_u16();
        let is_success = response.status().is_success();
        let body = response.bytes().await?;
        if !is_success {
            return Err(purchase_error_from_body(status, &body));
        }

        let envelope: InGamePurchaseEnvelope = serde_json::from_slice(&body)?;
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
        let Some(result) = envelope.data else {
            return Err(SdkError::Serialization("Missing purchase data".into()));
        };
        if result.request_id != request.request_id || result.status.trim().is_empty() {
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
        Ok(result)
    }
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
    SdkError::PlatformPurchase {
        http_status,
        code: code
            .filter(|value| is_safe_purchase_error_code(value))
            .map(str::to_owned),
        user_message: user_message
            .filter(|value| is_safe_purchase_user_message(value))
            .map(str::to_owned),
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
