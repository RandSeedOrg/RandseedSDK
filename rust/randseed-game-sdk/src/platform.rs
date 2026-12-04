//! Platform client used by RandSeed game servers.
//!
//! Makes asynchronous requests to the room host's `http://platform.*` virtual
//! hosts.

use crate::errors::SdkError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Information about a player currently connected to the room.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlayerInfo {
    /// Player identifier.
    #[serde(rename = "playerId")]
    pub player_id: String,
    /// Connection time in epoch milliseconds.
    #[serde(rename = "joinedAt")]
    pub joined_at: u64,
}

/// Information about a connected player with optional display-profile hints.
///
/// These fields are presentation hints only. In particular,
/// `is_game_creator` must not be used to authorize an action.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlayerProfileInfo {
    /// Player identifier.
    #[serde(rename = "playerId")]
    pub player_id: String,
    /// Connection time in epoch milliseconds.
    #[serde(rename = "joinedAt")]
    pub joined_at: u64,
    /// Optional game-scoped display name.
    #[serde(
        rename = "displayName",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub display_name: Option<String>,
    /// Optional game-scoped avatar URL.
    #[serde(rename = "avatarUrl", default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    /// Optional hint that the connected player created this game.
    ///
    /// This is display-only metadata, not an authorization signal.
    #[serde(
        rename = "isGameCreator",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub is_game_creator: Option<bool>,
}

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
    /// Stable result code, when present.
    pub code: Option<String>,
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
struct InGamePurchaseEnvelope {
    success: bool,
    data: Option<InGamePurchaseResponse>,
    error: Option<String>,
    #[serde(flatten)]
    extra_fields: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct SqlResponse {
    #[serde(default)]
    rows: Vec<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct BroadcastResponse {
    success: bool,
    #[serde(rename = "recipientCount", default)]
    recipient_count: u64,
}

#[derive(Debug, Deserialize)]
struct SendResponse {
    success: bool,
    #[serde(default)]
    delivered: bool,
}

#[derive(Debug, Deserialize)]
struct PlayersResponse {
    #[serde(default)]
    players: Vec<PlayerInfo>,
}

#[derive(Debug, Deserialize)]
struct ProfilePlayersResponse {
    #[serde(default)]
    players: Vec<PlayerProfileInfo>,
}

#[derive(Debug, Deserialize)]
struct KvGetResponse {
    value: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct KvMutationResponse {
    success: bool,
}

/// Asynchronous client for room-host platform services.
#[derive(Debug, Clone)]
pub struct PlatformClient {
    client: reqwest::Client,
    vhost_map: HashMap<String, String>,
}

impl Default for PlatformClient {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformClient {
    /// Create a client that targets the default `http://platform.*` virtual hosts.
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::new(),
            vhost_map: HashMap::new(),
        }
    }

    /// Create a client with custom virtual-host mappings, useful for local testing.
    pub fn with_vhost_map(vhost_map: HashMap<String, String>) -> Self {
        Self {
            client: reqwest::Client::new(),
            vhost_map,
        }
    }

    /// Return the typed client for the room-host game-owned data service.
    pub fn data(&self) -> crate::game_data::GameDataClient {
        crate::game_data::GameDataClient::new(self.client.clone(), self.vhost_map.clone())
    }

    /// Submit a purchase; the room host verifies the player and derives identity.
    pub async fn purchase(
        &self,
        request: InGamePurchaseRequest,
    ) -> Result<InGamePurchaseResponse, SdkError> {
        validate_in_game_purchase(&request)?;

        let url = self.resolve_url("platform.payments", "/purchase");
        let response = self.client.post(&url).json(&request).send().await?;
        let status = response.status().as_u16();
        if !response.status().is_success() {
            return Err(SdkError::PlatformHttp(
                status,
                "In-game purchase request failed".into(),
            ));
        }

        let body = response.bytes().await?;
        let envelope: InGamePurchaseEnvelope = serde_json::from_slice(&body)?;
        if envelope
            .extra_fields
            .keys()
            .any(|field| field.to_ascii_lowercase().contains("principal"))
        {
            return Err(SdkError::Serialization("Principal field".into()));
        }
        if !envelope.success {
            let message = envelope
                .error
                .unwrap_or_else(|| "In-game purchase request failed".into());
            return Err(SdkError::PlatformHttp(status, message));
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
        Ok(result)
    }

    fn resolve_url(&self, vhost: &str, path: &str) -> String {
        let base = self
            .vhost_map
            .get(vhost)
            .cloned()
            .unwrap_or_else(|| format!("http://{}", vhost));
        let clean_path = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{}", path)
        };
        format!("{}{}", base, clean_path)
    }

    /// Execute a low-frequency parameterized SQLite query.
    pub async fn sql(
        &self,
        query: &str,
        params: Vec<serde_json::Value>,
    ) -> Result<Vec<serde_json::Value>, SdkError> {
        let url = self.resolve_url("platform.db", "/sql");
        let payload = serde_json::json!({
            "sql": query,
            "params": params,
        });

        let resp = self.client.post(&url).json(&payload).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: SqlResponse = resp.json().await?;
        Ok(data.rows)
    }

    /// Broadcast a WebSocket message to all online players in the room.
    ///
    /// Returns `(success, recipient_count)`.
    pub async fn broadcast(&self, message: serde_json::Value) -> Result<(bool, u64), SdkError> {
        let url = self.resolve_url("platform.broadcast", "/");
        let payload = serde_json::json!({
            "message": message,
        });

        let resp = self.client.post(&url).json(&payload).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: BroadcastResponse = resp.json().await?;
        Ok((data.success, data.recipient_count))
    }

    /// Send a private WebSocket message to one player.
    ///
    /// Returns `(success, delivered)`.
    pub async fn send(
        &self,
        player_id: &str,
        message: serde_json::Value,
    ) -> Result<(bool, bool), SdkError> {
        if player_id.trim().is_empty() {
            return Err(SdkError::Validation(
                "A valid playerId is required for a direct message.".into(),
            ));
        }

        let url = self.resolve_url("platform.send", "/");
        let payload = serde_json::json!({
            "playerId": player_id,
            "message": message,
        });

        let resp = self.client.post(&url).json(&payload).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: SendResponse = resp.json().await?;
        Ok((data.success, data.delivered))
    }

    /// Return the list of all online players in the room.
    pub async fn get_players(&self) -> Result<Vec<PlayerInfo>, SdkError> {
        let url = self.resolve_url("platform.players", "/");
        let resp = self.client.get(&url).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: PlayersResponse = resp.json().await?;
        Ok(data.players)
    }

    /// Return connected players and the optional display-profile hints exposed
    /// by the room host.
    ///
    /// Missing and `null` optional fields are represented as `None`. Unknown
    /// fields (including private account or principal data) are ignored.
    /// `is_game_creator` is display-only and must not be used for authorization.
    pub async fn get_players_with_profiles(&self) -> Result<Vec<PlayerProfileInfo>, SdkError> {
        let url = self.resolve_url("platform.players", "/");
        let resp = self.client.get(&url).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: ProfilePlayersResponse = resp.json().await?;
        Ok(data.players)
    }

    /// Read a temporary key-value entry for the room lifecycle.
    pub async fn kv_get(&self, key: &str) -> Result<Option<serde_json::Value>, SdkError> {
        if key.trim().is_empty() {
            return Err(SdkError::Validation(
                "A valid key is required for the room key-value store.".into(),
            ));
        }

        let path = format!("/{}", urlencoding::encode(key));
        let url = self.resolve_url("platform.kv", &path);
        let resp = self.client.get(&url).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: KvGetResponse = resp.json().await?;
        Ok(data.value)
    }

    /// Write or update a temporary key-value entry for the room lifecycle.
    pub async fn kv_put(&self, key: &str, value: serde_json::Value) -> Result<bool, SdkError> {
        if key.trim().is_empty() {
            return Err(SdkError::Validation(
                "A valid key is required for the room key-value store.".into(),
            ));
        }

        let path = format!("/{}", urlencoding::encode(key));
        let url = self.resolve_url("platform.kv", &path);
        let payload = serde_json::json!({
            "value": value,
        });

        let resp = self.client.put(&url).json(&payload).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: KvMutationResponse = resp.json().await?;
        Ok(data.success)
    }

    /// Delete a temporary key-value entry for the room lifecycle.
    pub async fn kv_delete(&self, key: &str) -> Result<bool, SdkError> {
        if key.trim().is_empty() {
            return Err(SdkError::Validation(
                "A valid key is required for the room key-value store.".into(),
            ));
        }

        let path = format!("/{}", urlencoding::encode(key));
        let url = self.resolve_url("platform.kv", &path);
        let resp = self.client.delete(&url).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            return Err(SdkError::PlatformHttp(status, err_text));
        }

        let data: KvMutationResponse = resp.json().await?;
        Ok(data.success)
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
