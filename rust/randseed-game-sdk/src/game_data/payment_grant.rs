use super::GameDataClient;
use crate::{decode_payment_fulfilled_command, GameCommand, PaymentFulfilledEvent, SdkError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeSet;

const MAX_SAFE_REVISION: u64 = 9_007_199_254_740_991;

/// Required request for an authorized v1 grant on a compatible host.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GameDataPaymentGrantRequest {
    /// Required immutable event from the authenticated Room command channel.
    pub payment: PaymentFulfilledEvent,
    /// Required 1–25 unique, recipient-owned document puts.
    pub mutations: Vec<GameDataPaymentGrantPut>,
}

/// Required compare-and-swap mutation for one document in a grant.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "op",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum GameDataPaymentGrantPut {
    /// Required variant for a payment grant mutation.
    Put {
        /// Required game-owned collection.
        collection: String,
        /// Required document ID. Include the exact player in `value.userId` for other IDs.
        id: String,
        /// Required current expected revision, or 0 for a new document.
        expected_revision: u64,
        /// Required flat scalar inventory fields for the authorized asset update.
        value: Map<String, Value>,
    },
}

/// Required item committed in the original payment grant transaction.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GameDataPaymentGrantItem {
    /// Required committed collection.
    pub collection: String,
    /// Required original committed document ID.
    pub id: String,
    /// Required committed revision. Read Game Data for the current revision.
    pub revision: u64,
    /// Required false value for a committed put.
    pub deleted: bool,
}

/// Required durable receipt for a new commit or an authorized replay.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GameDataPaymentGrantReceipt {
    /// Required original event UUID with exact spelling.
    pub event_id: String,
    /// Required original order UUID matching event_id under v1.
    pub order_id: String,
    /// Required original committed puts, including after a recomputed replay.
    pub items: Vec<GameDataPaymentGrantItem>,
}

impl GameDataClient {
    /// Required to earn a durable receipt on an opted-in payment host.
    /// Use the authorized recipient's inventory puts and the trusted event.
    /// Replay can return the original receipt. An unsupported or uncertain
    /// outcome returns an error. Keep the paid order for recovery.
    pub async fn commit_payment_grant(
        &self,
        input: &GameDataPaymentGrantRequest,
    ) -> Result<GameDataPaymentGrantReceipt, SdkError> {
        let event = &input.payment;
        // Reuse the existing payload validation. The host authenticates the actual grant request.
        decode_payment_fulfilled_command(&GameCommand {
            command_type: "PAYMENT_FULFILLED".into(),
            data: Some(serde_json::to_value(event)?),
            issuer: Some("PLATFORM_PAYMENT_OUTBOX".into()),
            timestamp: Some(event.timestamp),
        })?;
        if !valid_puts(&input.mutations, &event.user_id) {
            return Err(SdkError::Validation(
                "Payment grant puts must be valid, recipient-owned and unique.".into(),
            ));
        }
        self.call::<GameDataPaymentGrantReceipt>("mutate", serde_json::to_value(input)?)
            .await?
            .filter(|receipt| valid_receipt(receipt, event))
            .ok_or_else(|| SdkError::PlatformData {
                status: 200,
                code: "GAME_DATA_INVALID_RESPONSE".into(),
            })
    }
}

fn valid_target(collection: &str, id: &str) -> bool {
    let collection_chars = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    let id_chars = |byte: u8| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte);
    collection.len() <= 64
        && collection.starts_with(|ch: char| ch.is_ascii_alphabetic())
        && collection.bytes().all(collection_chars)
        && !collection.starts_with("platform_")
        && (1..=256).contains(&id.len())
        && id.bytes().all(id_chars)
}

fn valid_puts(puts: &[GameDataPaymentGrantPut], user_id: &str) -> bool {
    let mut targets = BTreeSet::new();
    let scalar =
        |value: &Value| matches!(value, Value::String(_) | Value::Bool(_) | Value::Number(_));
    (1..=25).contains(&puts.len())
        && puts.iter().all(|put| {
            let GameDataPaymentGrantPut::Put {
                collection,
                id,
                expected_revision,
                value,
            } = put;
            let owner = value.get("userId").map(Value::as_str).unwrap_or(Some(id));
            owner == Some(user_id)
                && value.keys().any(|field| field != "userId")
                && value.values().all(scalar)
                && valid_target(collection, id)
                && *expected_revision <= MAX_SAFE_REVISION
                && targets.insert((collection, id))
        })
}

fn valid_receipt(receipt: &GameDataPaymentGrantReceipt, event: &PaymentFulfilledEvent) -> bool {
    let mut targets = BTreeSet::new();
    receipt.event_id == event.event_id
        && receipt.order_id == event.order_id
        && (1..=25).contains(&receipt.items.len())
        && receipt.items.iter().all(|item| {
            valid_target(&item.collection, &item.id)
                && !item.deleted
                && (1..=MAX_SAFE_REVISION).contains(&item.revision)
                && targets.insert((&item.collection, &item.id))
        })
}
