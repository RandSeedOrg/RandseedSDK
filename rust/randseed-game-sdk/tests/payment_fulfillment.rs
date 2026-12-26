use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use randseed_game_sdk::{
    create_game_router, decode_payment_fulfilled_command, CommandResult, GameCommand, GameManifest,
    GameResult, GameServer, InitResult, MatchConfig, PlayerEventResult, SdkError, TickContext,
    TickResult,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;

fn fixture() -> GameCommand {
    serde_json::from_str(include_str!("fixtures/payment-fulfillment-v1.json")).unwrap()
}

#[test]
fn accepts_wire_values_and_preserves_uuid_spelling_and_atomic_units() {
    let command = fixture();
    let event = decode_payment_fulfilled_command(&command).unwrap().unwrap();
    assert_eq!(serde_json::to_value(&event).unwrap(), command.data.unwrap());
    let upper = event.event_id.to_uppercase();
    for id in [
        upper.clone(),
        upper.replace('-', ""),
        format!("urn:uuid:{upper}"),
        format!("{{{upper}}}"),
    ] {
        let mut command = fixture();
        let data = command.data.as_mut().unwrap();
        data["eventId"] = json!(id);
        data["orderId"] = json!(id);
        data["currency"] = json!("bonus");
        data["amount"] = json!("18446744073709551615");
        let decoded = decode_payment_fulfilled_command(&command).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(decoded).unwrap(),
            command.data.unwrap()
        );
    }
    let mut command = fixture();
    command.data.as_mut().unwrap()["amount"] = json!("1");
    assert_eq!(
        decode_payment_fulfilled_command(&command)
            .unwrap()
            .unwrap()
            .amount,
        "1"
    );
    command.command_type = "reset".into();
    assert!(decode_payment_fulfilled_command(&command)
        .unwrap()
        .is_none());
}

#[test]
fn rejects_malformed_fulfillment() {
    for (field, value) in [
        ("orderId", json!("other")),
        ("gameId", json!(" ")),
        ("roomId", json!("é".repeat(65))),
        ("userId", json!("player\u{0}")),
        ("sku", json!("/bad")),
        ("itemName", json!("x".repeat(161))),
        ("currency", json!("USD")),
        ("amount", json!(0)),
        ("amount", json!("0")),
        ("amount", json!("01")),
        ("amount", json!("18446744073709551616")),
        ("timestamp", json!(9_007_199_254_740_992_u64)),
        ("payerPrincipal", json!("unexpected")),
    ] {
        let mut command = fixture();
        command.data.as_mut().unwrap()[field] = value;
        assert!(
            matches!(
                decode_payment_fulfilled_command(&command),
                Err(SdkError::Validation(_))
            ),
            "{field}"
        );
    }
    for (issuer, timestamp, data) in [
        (Some("player".into()), fixture().timestamp, fixture().data),
        (fixture().issuer, None, fixture().data),
        (fixture().issuer, fixture().timestamp, None),
    ] {
        let command = GameCommand {
            issuer,
            timestamp,
            data,
            ..fixture()
        };
        assert!(matches!(
            decode_payment_fulfilled_command(&command),
            Err(SdkError::Validation(_))
        ));
    }
}

struct PaymentGame;

#[async_trait::async_trait]
impl GameServer for PaymentGame {
    async fn manifest(&self) -> Result<GameManifest, SdkError> {
        let fixture: Value = serde_json::from_str(include_str!("fixtures/room-host-v1.json"))?;
        serde_json::from_value(fixture["manifest"].clone()).map_err(Into::into)
    }
    async fn init(&self, _: MatchConfig) -> Result<InitResult, SdkError> {
        unreachable!()
    }
    async fn tick(&self, _: TickContext, _: Value) -> Result<TickResult, SdkError> {
        unreachable!()
    }
    async fn on_player_join(&self, _: String, _: Value) -> Result<PlayerEventResult, SdkError> {
        unreachable!()
    }
    async fn on_player_leave(&self, _: String, _: Value) -> Result<PlayerEventResult, SdkError> {
        unreachable!()
    }
    async fn is_game_over(&self, _: Value) -> Result<GameResult, SdkError> {
        unreachable!()
    }

    async fn on_command(
        &self,
        command: GameCommand,
        state: Value,
    ) -> Result<CommandResult, SdkError> {
        let event = decode_payment_fulfilled_command(&command)?.unwrap();
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            fixture().data.unwrap()
        );
        let state = if state["applied"].as_array().unwrap().is_empty() {
            json!({ "applied": [event.event_id], "units": 1 })
        } else {
            state
        };
        serde_json::from_value(json!({ "state": state })).map_err(Into::into)
    }
}

#[tokio::test]
async fn host_command_replay_has_one_application_in_saved_state() {
    let mut state = json!({ "applied": [], "units": 0 });
    let command = fixture();
    for _ in 0..2 {
        let request = Request::post("/onCommand")
            .header("Content-Type", "application/json")
            .body(Body::from(
                json!({ "command": command, "state": state }).to_string(),
            ))
            .unwrap();
        let response = create_game_router(Arc::new(PaymentGame), None)
            .oneshot(request)
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let result: CommandResult = serde_json::from_slice(&body).unwrap();
        state = result.state;
        assert_eq!(
            state,
            json!({ "applied": [command.data.as_ref().unwrap()["eventId"]], "units": 1 })
        );
    }
}
