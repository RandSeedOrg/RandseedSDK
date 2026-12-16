use crate::errors::{SdkError, SdkErrorCode};
use serde::{de::Error, Deserialize, Deserializer};
use std::collections::HashSet;

const MAX_GUARDED_ACTIONS: usize = 64;
const MAX_GUARDED_NAME_BYTES: usize = 64;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

pub(crate) fn validate_guarded_declaration(actions: Option<&[String]>) -> Result<(), SdkError> {
    actions.map_or(Ok(()), validate_guarded_actions)
}

pub(crate) fn validate_guarded_actions(actions: &[String]) -> Result<(), SdkError> {
    let mut distinct = HashSet::new();
    let valid = (1..=MAX_GUARDED_ACTIONS).contains(&actions.len())
        && actions.iter().all(|name| {
            (1..=MAX_GUARDED_NAME_BYTES).contains(&name.len())
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
                && distinct.insert(name)
        });
    if !valid {
        return Err(SdkError::protocol_with_message(
            SdkErrorCode::InvalidManifest,
            "guardedHumanActions must have 1 to 64 unique action names.",
        ));
    }
    Ok(())
}

pub(crate) fn deserialize_server_time<'de, D>(deserializer: D) -> Result<Option<u64>, D::Error>
where
    D: Deserializer<'de>,
{
    let number = f64::deserialize(deserializer)?;
    if !(1.0..=MAX_SAFE_INTEGER).contains(&number) || number.fract() != 0.0 {
        return Err(D::Error::custom(
            "serverTimeMs must be a positive safe integer",
        ));
    }
    Ok(Some(number as u64))
}

#[cfg(test)]
mod tests {
    use crate::GameManifest;
    use serde_json::{json, Value};

    fn base_manifest() -> Value {
        json!({
            "title": "guard fixture", "version": "1", "minPlayers": 1, "maxPlayers": 2,
            "tickRateHz": 1, "persistentTable": true,
        })
    }

    #[test]
    fn only_the_opted_in_manifest_response_declares_v2() {
        use crate::types::GameManifestResponse;

        let manifest: GameManifest = serde_json::from_value(base_manifest()).unwrap();
        let legacy = serde_json::to_value(&manifest).unwrap();
        assert!(legacy.get("guardedHumanActionsVersion").is_none());
        assert!(legacy.get("guardedHumanActions").is_none());
        let actions = ["settle".to_string()];
        let opted_in = serde_json::to_value(GameManifestResponse {
            manifest: &manifest,
            active_roster_v1: false,
            guarded_human_actions_v2: Some(&actions),
        })
        .unwrap();
        assert_eq!(opted_in["guardedHumanActionsVersion"], 2);
        assert_eq!(opted_in["guardedHumanActions"], json!(["settle"]));
    }

    #[test]
    fn legacy_and_opted_in_versions_validate_without_changing_public_manifest_literals() {
        let legacy = base_manifest();
        assert!(serde_json::from_value::<GameManifest>(legacy.clone()).is_ok());
        let mut opted_in = legacy;
        opted_in["guardedHumanActionsVersion"] = json!(2);
        assert!(serde_json::from_value::<GameManifest>(opted_in.clone()).is_err());
        opted_in["guardedHumanActions"] = json!(["settle"]);
        assert!(serde_json::from_value::<GameManifest>(opted_in.clone()).is_ok());
        for version in [json!(null), json!(1), json!("2"), json!(3)] {
            let mut invalid = opted_in.clone();
            invalid["guardedHumanActionsVersion"] = version;
            assert!(serde_json::from_value::<GameManifest>(invalid).is_err());
        }
        for actions in [
            json!(null),
            json!([]),
            json!(["dupe", "dupe"]),
            json!(["move\n"]),
        ] {
            let mut invalid = opted_in.clone();
            invalid["guardedHumanActions"] = actions;
            assert!(serde_json::from_value::<GameManifest>(invalid).is_err());
        }
    }
}
