use axum::{http::StatusCode, routing::post, Json, Router};
use randseed_game_sdk::{
    decode_payment_fulfilled_command, GameCommand, GameDataClient, GameDataPaymentGrantRequest,
    PlatformClient, SdkError,
};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/payment-grant-v1.json")).unwrap()
}

fn grant_request(envelope: &Value) -> GameDataPaymentGrantRequest {
    serde_json::from_value(envelope["request"].clone()).unwrap()
}

async fn serve(status: StatusCode, reply: Value, expected: Value) -> GameDataClient {
    let router = Router::new().route(
        "/mutate",
        post(move |Json(body): Json<Value>| async move {
            assert_eq!(body, expected);
            (status, Json(reply))
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    PlatformClient::with_vhost_map([("platform.data".into(), base)].into()).data()
}

#[tokio::test]
async fn grants_use_exact_wire_and_replay_returns_original_items() {
    let wire = fixture();
    let command: GameCommand =
        serde_json::from_str(include_str!("fixtures/payment-fulfillment-v1.json")).unwrap();
    let request = grant_request(&wire["request"]);
    assert_eq!(
        request.payment,
        decode_payment_fulfilled_command(&command).unwrap().unwrap()
    );
    let data = serve(
        StatusCode::OK,
        wire["response"].clone(),
        wire["request"].clone(),
    )
    .await;
    let receipt = data.commit_payment_grant(&request).await.unwrap();
    assert_eq!(
        serde_json::to_value(&receipt).unwrap(),
        wire["response"]["data"]
    );

    let mut replay = wire["request"].clone();
    replay["request"]["mutations"][0]["id"] =
        json!(format!("{}:other-key", request.payment.user_id));
    replay["request"]["mutations"][0]["expectedRevision"] = json!(10);
    let request = grant_request(&replay);
    let data = serve(StatusCode::OK, wire["response"].clone(), replay).await;
    assert_eq!(data.commit_payment_grant(&request).await.unwrap(), receipt);
}

#[test]
fn mixed_request_or_non_put_mutation_does_not_deserialize() {
    let mut mixed = fixture()["request"]["request"].clone();
    mixed["idempotencyKey"] = json!("generic-fallback");
    assert!(serde_json::from_value::<GameDataPaymentGrantRequest>(mixed).is_err());
    let mut bad_put = fixture()["request"]["request"].clone();
    bad_put["mutations"][0]["op"] = json!("delete");
    assert!(serde_json::from_value::<GameDataPaymentGrantRequest>(bad_put).is_err());
}

#[tokio::test]
async fn contradictory_owner_is_rejected_before_sending() {
    let mut wire = fixture()["request"].clone();
    wire["request"]["mutations"][0]["id"] = wire["request"]["payment"]["userId"].clone();
    wire["request"]["mutations"][0]["value"]["userId"] = json!("another-player");
    let request = grant_request(&wire);
    let data =
        PlatformClient::with_vhost_map([("platform.data".into(), "unreachable".into())].into())
            .data();
    assert!(matches!(
        data.commit_payment_grant(&request).await,
        Err(SdkError::Validation(_))
    ));
}

#[tokio::test]
async fn invalid_receipts_are_never_interpreted_as_committed() {
    let wire = fixture();
    let request = grant_request(&wire["request"]);
    let mut generic = wire["response"]["data"].clone();
    generic.as_object_mut().unwrap().remove("eventId");
    generic["idempotencyKey"] = json!("generic");
    let mut foreign = wire["response"]["data"].clone();
    foreign["orderId"] = json!("another-order");
    let mut deleted = wire["response"]["data"].clone();
    deleted["items"][0]["deleted"] = json!(true);
    let mut duplicates = wire["response"]["data"].clone();
    let item = duplicates["items"][0].clone();
    duplicates["items"] = json!([item, item]);
    for malformed in [Value::Null, generic, foreign, deleted, duplicates] {
        let data = serve(
            StatusCode::OK,
            json!({ "success": true, "data": malformed }),
            wire["request"].clone(),
        )
        .await;
        assert_eq!(
            data.commit_payment_grant(&request)
                .await
                .unwrap_err()
                .platform_data_code(),
            Some("GAME_DATA_INVALID_RESPONSE")
        );
    }
}

#[tokio::test]
async fn an_old_host_rejection_surfaces_as_a_platform_error() {
    let wire = fixture();
    let request = grant_request(&wire["request"]);
    let data = serve(
        StatusCode::BAD_REQUEST,
        json!({ "success": false, "code": "INVALID_INPUT" }),
        wire["request"].clone(),
    )
    .await;
    let error = data.commit_payment_grant(&request).await.unwrap_err();
    assert!(matches!(error, SdkError::PlatformData { status: 400, .. }));
    assert_eq!(error.platform_data_code(), Some("INVALID_INPUT"));
}
