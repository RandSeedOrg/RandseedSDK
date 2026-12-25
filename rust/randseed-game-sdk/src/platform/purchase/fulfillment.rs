use super::{is_item_id, is_positive_atomic, is_uuid};
use crate::{GameCommand, SdkError};
use serde::{Deserialize, Serialize};

const MAX_SAFE_TIMESTAMP: u64 = 9_007_199_254_740_991;

/// Required wire values when handling trusted v1 payment fulfillment.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PaymentFulfilledEvent {
    /// Required durable deduplication key. Preserve its exact bytes on replay.
    pub event_id: String,
    /// Required frozen order ID. It equals event_id on the v1 wire.
    pub order_id: String,
    /// Required game scope bound by the host.
    pub game_id: String,
    /// Required Room scope bound by the host.
    pub room_id: String,
    /// Required Room-scoped player ID. It is not an Account principal.
    pub user_id: String,
    /// Required game-authored product ID.
    pub sku: String,
    /// Required frozen player-facing product name.
    pub item_name: String,
    /// Required currency on the posted order, `gcoin` or `bonus`.
    pub currency: String,
    /// Required positive uint64 decimal string in six-decimal atomic units.
    pub amount: String,
    /// Required purchase completion time captured by the fulfillment outbox in Unix milliseconds.
    pub timestamp: u64,
}

/// Optional helper for a game's authenticated host command handler.
///
/// An unrelated command returns `Ok(None)`. A malformed payment command returns
/// [`SdkError::Validation`]. The issuer field does not authenticate the command.
/// Games that parse manually still need to validate the scope and apply the
/// entitlement and event ID atomically. Decoding does not grant an item.
pub fn decode_payment_fulfilled_command(
    command: &GameCommand,
) -> Result<Option<PaymentFulfilledEvent>, SdkError> {
    if command.command_type != "PAYMENT_FULFILLED" {
        return Ok(None);
    }
    if command.issuer.as_deref() != Some("PLATFORM_PAYMENT_OUTBOX")
        || !command.timestamp.is_some_and(is_safe_timestamp)
    {
        return Err(invalid_command());
    }
    let data = command.data.as_ref().ok_or_else(invalid_command)?;
    let event = PaymentFulfilledEvent::deserialize(data).map_err(|_| invalid_command())?;
    if !is_valid_event(&event) {
        return Err(invalid_command());
    }
    Ok(Some(event))
}

fn is_valid_event(event: &PaymentFulfilledEvent) -> bool {
    is_event_uuid(&event.event_id)
        && event.event_id == event.order_id
        && is_payment_identifier(&event.game_id)
        && is_payment_identifier(&event.room_id)
        && is_payment_identifier(&event.user_id)
        && is_item_id(&event.sku)
        && is_payment_item_name(&event.item_name)
        && matches!(event.currency.as_str(), "gcoin" | "bonus")
        && is_positive_atomic(&event.amount)
        && is_safe_timestamp(event.timestamp)
}

fn is_event_uuid(value: &str) -> bool {
    if value.len() == 32 {
        return value.bytes().all(|byte| byte.is_ascii_hexdigit());
    }
    let hyphenated = value
        .strip_prefix("urn:uuid:")
        .or_else(|| {
            value
                .strip_prefix('{')
                .and_then(|inner| inner.strip_suffix('}'))
        })
        .unwrap_or(value);
    is_uuid(hyphenated)
}

pub(super) fn is_payment_identifier(value: &str) -> bool {
    value.len() <= 128 && !value.trim().is_empty() && !value.chars().any(char::is_control)
}

pub(super) fn is_payment_item_name(value: &str) -> bool {
    value.len() <= 640
        && !value.trim().is_empty()
        && value.chars().count() <= 160
        && !value.chars().any(char::is_control)
}

fn is_safe_timestamp(value: u64) -> bool {
    (1..=MAX_SAFE_TIMESTAMP).contains(&value)
}

fn invalid_command() -> SdkError {
    SdkError::Validation("Payment fulfillment command is invalid.".into())
}
