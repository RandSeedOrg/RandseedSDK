//! Optional gameplay profiles for existing Room input and guarded manifests.

use crate::errors::{SdkError, SdkErrorCode};
use crate::room_authority::validate_guarded_actions;
use serde::Deserialize;
use serde_json::Value;

const MAX_NAME_BYTES: usize = 64;
const MAX_GUARD_BYTES: usize = 128;

#[derive(Debug, Deserialize)]
#[serde(tag = "gameplayMode", rename_all = "kebab-case", deny_unknown_fields)]
enum ProfileConfig {
    StateBased { actions: Vec<String> },
    RealTime {},
    Hybrid { actions: HybridActions },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
struct HybridActions {
    state_based: Vec<String>,
    real_time: Vec<String>,
}

/// **Interface level: Optional.** Validated gameplay selection for a server
/// that opts into a gameplay declaration and the related SDK helpers.
/// Omit this profile to keep the existing manifest and input handling.
#[derive(Debug)]
pub struct GameplayProfile(ProfileConfig);

fn invalid_profile() -> SdkError {
    SdkError::protocol_with_message(
        SdkErrorCode::InvalidManifest,
        "Invalid gameplay mode configuration.",
    )
}

impl GameplayProfile {
    /// **Interface level: Optional.** Parse a supplied gameplay configuration.
    ///
    /// A valid configuration is required to use the profile methods. An
    /// invalid configuration returns `INVALID_MANIFEST`. Games without a
    /// declaration can omit the profile. This reads the supplied text only.
    pub fn parse(json: &str) -> Result<Self, SdkError> {
        let value: Value = serde_json::from_str(json).map_err(|_| invalid_profile())?;
        if value["gameplayMode"] == "hybrid" && !value["actions"].is_object() {
            return Err(invalid_profile());
        }
        let config = ProfileConfig::deserialize(value).map_err(|_| invalid_profile())?;
        match &config {
            ProfileConfig::StateBased { actions } => validate_guarded_actions(actions)?,
            ProfileConfig::RealTime {} => {}
            ProfileConfig::Hybrid { actions } => {
                validate_guarded_actions(&actions.state_based)?;
                validate_guarded_actions(&actions.real_time)?;
                if actions
                    .state_based
                    .iter()
                    .any(|name| actions.real_time.contains(name))
                {
                    return Err(invalid_profile());
                }
            }
        }
        Ok(Self(config))
    }

    /// **Interface level: Optional.** Return state-based action names for the
    /// existing Guard v2 server hook. Real-time profiles return `None`.
    ///
    /// Verify target host support before returning these names from the hook.
    /// Games that omit the hook retain their existing admission contract.
    pub fn guarded_human_actions_v2(&self) -> Option<&[String]> {
        match &self.0 {
            ProfileConfig::StateBased { actions } => Some(actions),
            ProfileConfig::Hybrid { actions } => Some(&actions.state_based),
            ProfileConfig::RealTime {} => None,
        }
    }

    /// **Interface level: Optional.** Compare incoming input with the actual
    /// dispatched action name before effects, including at the current tick.
    ///
    /// For a state-based action, pass the independently computed authoritative
    /// guard. A real-time action must omit the wire and expected guards.
    /// Invalid input returns false. The caller still owns authorization, game
    /// rules, timeouts, and outcomes when using or omitting this helper.
    pub fn matches_gameplay_action(
        &self,
        name: &str,
        data: &Value,
        expected_guard: Option<&str>,
    ) -> bool {
        let Some(data) = data.as_object() else {
            return false;
        };
        if !is_action_name(name) || data.get("action").and_then(Value::as_str) != Some(name) {
            return false;
        }
        let supplied = data.get("actionGuard");
        if self
            .guarded_human_actions_v2()
            .is_some_and(|actions| actions.iter().any(|action| action == name))
        {
            return expected_guard.is_some_and(is_action_guard)
                && supplied.and_then(Value::as_str) == expected_guard;
        }
        self.is_real_time_action(name) && supplied.is_none() && expected_guard.is_none()
    }

    fn is_real_time_action(&self, name: &str) -> bool {
        match &self.0 {
            ProfileConfig::RealTime {} => true,
            ProfileConfig::Hybrid { actions } => {
                actions.real_time.iter().any(|action| action == name)
            }
            ProfileConfig::StateBased { .. } => false,
        }
    }
}

fn is_action_name(value: &str) -> bool {
    (1..=MAX_NAME_BYTES).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

fn is_action_guard(value: &str) -> bool {
    (1..=MAX_GUARD_BYTES).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
}
