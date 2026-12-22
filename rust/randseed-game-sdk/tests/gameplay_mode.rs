use async_trait::async_trait;
use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use randseed_game_sdk::{
    create_game_router, GameManifest, GameResult, GameServer, GameplayProfile, InitResult,
    MatchConfig, PlayerEventResult, SdkError, SdkErrorCode, TickContext, TickResult,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../../../protocol/gameplay-cases.json")).unwrap()
}

struct ManifestGame(Option<GameplayProfile>);

#[async_trait]
impl GameServer for ManifestGame {
    async fn manifest(&self) -> Result<GameManifest, SdkError> {
        Ok(GameManifest {
            title: "Gameplay fixture".into(),
            version: "1.0.0".into(),
            min_players: 1,
            max_players: 3,
            tick_rate_hz: 20.0,
            persistent_table: false,
            options_schema: None,
            player_view_mode: None,
            result_definition: None,
        })
    }

    fn guarded_human_actions_v2(&self) -> Option<&[String]> {
        self.0.as_ref()?.guarded_human_actions_v2()
    }

    async fn init(&self, _: MatchConfig) -> Result<InitResult, SdkError> {
        unreachable!("only GET /manifest is exercised")
    }

    async fn tick(&self, _: TickContext, _: Value) -> Result<TickResult, SdkError> {
        unreachable!("only GET /manifest is exercised")
    }

    async fn on_player_join(&self, _: String, _: Value) -> Result<PlayerEventResult, SdkError> {
        unreachable!("only GET /manifest is exercised")
    }

    async fn on_player_leave(&self, _: String, _: Value) -> Result<PlayerEventResult, SdkError> {
        unreachable!("only GET /manifest is exercised")
    }

    async fn is_game_over(&self, _: Value) -> Result<GameResult, SdkError> {
        unreachable!("only GET /manifest is exercised")
    }
}

async fn manifest(profile: Option<GameplayProfile>) -> Value {
    let server = create_game_router(
        Arc::new(ManifestGame(profile)),
        Some("gameplay-test".into()),
    );
    let request = Request::builder()
        .uri("/manifest")
        .body(Body::empty())
        .unwrap();
    let response = server.oneshot(request).await.unwrap();
    assert_eq!(response.status().as_u16(), 200);
    serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
}

#[tokio::test]
async fn gameplay_mode_matches_shared_actions_and_emits_guarded_manifest_fields() {
    let legacy = manifest(None).await;
    for key in ["guardedHumanActionsVersion", "guardedHumanActions"] {
        assert!(legacy.get(key).is_none());
    }
    for case in fixtures()["profiles"].as_array().unwrap() {
        let profile = GameplayProfile::parse(&case["config"].to_string()).unwrap();
        for action in case["examples"].as_array().unwrap() {
            assert!(profile.matches_gameplay_action(
                action["name"].as_str().unwrap(),
                &action["data"],
                action["guard"].as_str(),
            ));
        }
        let actual = manifest(Some(profile)).await;
        let expected = case["manifest"].as_object().unwrap();
        for key in ["guardedHumanActionsVersion", "guardedHumanActions"] {
            assert_eq!(actual.get(key), expected.get(key));
        }
        assert!(actual.get("gameplayMode").is_none());
    }
}

#[test]
fn gameplay_mode_rejects_malformed_shared_profiles_and_inputs() {
    let cases = fixtures();
    assert_eq!(
        GameplayProfile::parse(r#"{"gameplayMode":"hybrid","actions":[["move"],["steer"]]}"#)
            .unwrap_err()
            .code(),
        SdkErrorCode::InvalidManifest
    );
    for invalid in cases["invalidConfigs"].as_array().unwrap() {
        let error = GameplayProfile::parse(&invalid.to_string()).unwrap_err();
        assert_eq!(error.code(), SdkErrorCode::InvalidManifest);
    }
    for action in cases["rejectedActions"].as_array().unwrap() {
        let config = cases["profiles"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["config"]["gameplayMode"] == action["gameplayMode"])
            .unwrap();
        let profile = GameplayProfile::parse(&config["config"].to_string()).unwrap();
        assert!(!profile.matches_gameplay_action(
            action["name"].as_str().unwrap(),
            &action["data"],
            action["expectedGuard"].as_str(),
        ));
    }
}

#[test]
fn gameplay_mode_preserves_order_and_enforces_action_and_guard_bounds() {
    let mut actions: Vec<_> = (0..64)
        .rev()
        .map(|index| format!("action_{index}"))
        .collect();
    let config = json!({ "gameplayMode": "state-based", "actions": &actions });
    let profile = GameplayProfile::parse(&config.to_string()).unwrap();
    assert_eq!(profile.guarded_human_actions_v2(), Some(actions.as_slice()));
    let guard = "a".repeat(128);
    assert!(profile.matches_gameplay_action(
        "action_0",
        &json!({ "action": "action_0", "actionGuard": &guard }),
        Some(&guard),
    ));
    for invalid in [
        "".to_owned(),
        "a".repeat(129),
        "guard\n".to_owned(),
        "guard/invalid".to_owned(),
    ] {
        assert!(!profile.matches_gameplay_action(
            "action_0",
            &json!({ "action": "action_0", "actionGuard": &invalid }),
            Some(&invalid),
        ));
    }
    actions.push("extra".into());
    let config = json!({ "gameplayMode": "state-based", "actions": actions });
    assert_eq!(
        GameplayProfile::parse(&config.to_string())
            .unwrap_err()
            .code(),
        SdkErrorCode::InvalidManifest
    );
}
