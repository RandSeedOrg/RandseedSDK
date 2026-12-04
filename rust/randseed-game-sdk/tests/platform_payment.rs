use axum::{http::StatusCode, routing::post, Json, Router};
use randseed_game_sdk::{InGamePurchaseRequest, InGamePurchaseResponse, PlatformClient, SdkError};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::net::TcpListener;

const REQUEST_ID: &str = "9d04c330-532d-4c44-92f8-07e5f426aa70";

fn purchase_message_fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../protocol/fixtures/in-game-purchase-messages-v1.json"
    ))
    .unwrap()
}

fn request(currency: &str, item_id: &str, amount_atomic: &str) -> InGamePurchaseRequest {
    request_with_id(REQUEST_ID, currency, item_id, amount_atomic)
}

fn request_with_id(
    request_id: &str,
    currency: &str,
    item_id: &str,
    amount_atomic: &str,
) -> InGamePurchaseRequest {
    InGamePurchaseRequest {
        request_id: request_id.into(),
        player_id: "player-123".into(),
        item_id: item_id.into(),
        name: "Health Potion".into(),
        currency: currency.into(),
        amount_atomic: amount_atomic.into(),
    }
}

async fn client_for(app: Router) -> PlatformClient {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    PlatformClient::with_vhost_map(HashMap::from([("platform.payments".into(), base_url)]))
}

async fn client_for_response(body: Value) -> PlatformClient {
    client_for_status_response(StatusCode::OK, body).await
}

async fn client_for_status_response(status: StatusCode, body: Value) -> PlatformClient {
    let body = Arc::new(body);
    let app = Router::new().route(
        "/purchase",
        post(move || {
            let body = body.clone();
            async move { (status, Json((*body).clone())) }
        }),
    );
    client_for(app).await
}

fn purchase_app() -> Router {
    Router::new().route(
        "/purchase",
        post(|Json(payload): Json<Value>| async move {
            assert_eq!(payload.as_object().unwrap().len(), 6);
            assert_eq!(payload["playerId"], "player-123");
            let item_id = payload["itemId"].as_str().unwrap();
            let status = if item_id.starts_with("posted-") {
                "POSTED"
            } else {
                "PROCESSING"
            };
            let mut data = json!({ "requestId": payload["requestId"], "status": status });
            if status == "POSTED" {
                data["gameId"] = json!("game-1");
                data["transactionId"] = json!("42");
                data["currency"] = payload["currency"].clone();
                data["grossAtomic"] = payload["amountAtomic"].clone();
                data["feeAtomic"] = json!("12500");
                data["netAtomic"] = json!("237500");
                data["createdAtMs"] = json!(2000);
            }
            Json(json!({ "success": true, "data": data }))
        }),
    )
}

#[tokio::test]
async fn purchase_sends_room_scoped_request_for_both_currencies_and_statuses() {
    let client = client_for(purchase_app()).await;
    let cases = [
        (
            "gcoin",
            "processing",
            "9d04c330-532d-4c44-92f8-07e5f426aa70",
        ),
        ("gcoin", "posted", "75d958f8-8931-47d7-ab6d-27e6a9c6293f"),
        (
            "bonus",
            "processing",
            "e7c110d1-e736-45c4-a6ca-0bb5d7b02f51",
        ),
        ("bonus", "posted", "ad9b7bf4-5683-48ae-b195-36a586b5b633"),
    ];
    for (currency, status, request_id) in cases {
        let amount = if currency == "bonus" && status == "processing" {
            "18446744073709551615"
        } else {
            "250000"
        };
        let result = client
            .purchase(request_with_id(
                request_id,
                currency,
                &format!("{status}-{currency}"),
                amount,
            ))
            .await
            .unwrap();
        assert_eq!(result.request_id, request_id);
        assert_eq!(result.status, status.to_ascii_uppercase());
        if status == "posted" {
            assert_eq!(result.game_id.as_deref(), Some("game-1"));
            assert_eq!(result.currency.as_deref(), Some(currency));
            assert_eq!(result.transaction_id.as_deref(), Some("42"));
            assert_eq!(result.gross_atomic.as_deref(), Some(amount));
        }
    }
}

#[tokio::test]
async fn purchase_accepts_same_id_timed_out_receipt_with_null_condition() {
    let client = client_for_response(json!({
        "success": true,
        "data": {
            "requestId": REQUEST_ID,
            "status": "TIMED_OUT",
            "condition": null
        }
    }))
    .await;

    let result = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap();
    assert_eq!(result.request_id, REQUEST_ID);
    assert_eq!(result.status, "TIMED_OUT");
    assert_eq!(result.condition, None);
    assert_eq!(
        result.user_message.as_deref(),
        purchase_message_fixture()["resultMessages"]["TIMED_OUT"].as_str()
    );
}

#[tokio::test]
async fn purchase_preserves_safe_result_codes_and_player_messages() {
    let user_message = "Your wallet balance is below the amount required for this purchase.";
    let client = client_for_response(json!({
        "success": true,
        "data": {
            "requestId": REQUEST_ID,
            "status": "DECLINED_NO_DEBIT",
            "code": "INSUFFICIENT_BALANCE",
            "userMessage": user_message
        }
    }))
    .await;

    let result = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap();
    assert_eq!(result.status, "DECLINED_NO_DEBIT");
    assert_eq!(result.code.as_deref(), Some("INSUFFICIENT_BALANCE"));
    assert_eq!(result.user_message.as_deref(), Some(user_message));
}

#[tokio::test]
async fn purchase_uses_status_and_code_defaults_when_no_message_is_supplied() {
    let fixture = purchase_message_fixture();
    let client = client_for_response(json!({
        "success": true,
        "message": "操作成功",
        "data": {
            "requestId": REQUEST_ID,
            "status": "DECLINED_NO_DEBIT",
            "code": "INSUFFICIENT_BALANCE"
        }
    }))
    .await;

    let result = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap();
    assert_eq!(
        result.user_message.as_deref(),
        fixture["declinedMessages"]["INSUFFICIENT_BALANCE"].as_str()
    );
}

#[tokio::test]
async fn purchase_errors_preserve_safe_platform_details_without_raw_error_text() {
    let user_message = "The player is not authorized to purchase.";
    let client = client_for_status_response(
        StatusCode::FORBIDDEN,
        json!({
            "success": false,
            "code": "PLAYER_NOT_AUTHORIZED",
            "message": user_message,
            "error": "internal account response and trace"
        }),
    )
    .await;

    let error = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap_err();
    assert!(!error.retryable());
    match error {
        SdkError::PlatformPurchase {
            http_status,
            code,
            user_message: error_message,
        } => {
            assert_eq!(http_status, 403);
            assert_eq!(code.as_deref(), Some("PLAYER_NOT_AUTHORIZED"));
            assert_eq!(error_message.as_deref(), Some(user_message));
        }
        error => panic!("expected structured purchase error, got {error:?}"),
    }
}

#[tokio::test]
async fn purchase_preserves_application_errors_returned_with_success_http_status() {
    let user_message = "The purchase request conflicts with an existing order.";
    let client = client_for_response(json!({
        "success": false,
        "code": "ORDER_CONFLICT",
        "message": user_message,
        "error": "internal order details"
    }))
    .await;

    let error = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap_err();
    assert!(!error.retryable());
    match error {
        SdkError::PlatformPurchase {
            http_status,
            code,
            user_message: error_message,
        } => {
            assert_eq!(http_status, 200);
            assert_eq!(code.as_deref(), Some("ORDER_CONFLICT"));
            assert_eq!(error_message.as_deref(), Some(user_message));
        }
        error => panic!("expected structured purchase error, got {error:?}"),
    }
}

#[tokio::test]
async fn purchase_error_drops_malformed_display_details() {
    let client = client_for_status_response(
        StatusCode::SERVICE_UNAVAILABLE,
        json!({
            "success": false,
            "code": "private account error",
            "message": "Internal failure\ntrace",
            "error": "do not expose"
        }),
    )
    .await;

    let error = client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap_err();
    assert!(error.retryable());
    match error {
        SdkError::PlatformPurchase {
            http_status,
            code,
            user_message,
        } => {
            assert_eq!(http_status, 503);
            assert_eq!(code, None);
            assert_eq!(
                user_message.as_deref(),
                Some(
                    purchase_message_fixture()["fallbackMessages"]["uncertainHttpError"]
                        .as_str()
                        .unwrap()
                )
            );
        }
        error => panic!("expected structured purchase error, got {error:?}"),
    }
}

#[tokio::test]
async fn purchase_keeps_a_safe_code_when_the_platform_message_is_unsafe() {
    let client = client_for_status_response(
        StatusCode::FORBIDDEN,
        json!({
            "success": false,
            "code": "PLAYER_NOT_AUTHORIZED",
            "message": "Internal failure\ntrace"
        }),
    )
    .await;

    match client
        .purchase(request("gcoin", "health-potion", "250000"))
        .await
        .unwrap_err()
    {
        SdkError::PlatformPurchase {
            code, user_message, ..
        } => {
            assert_eq!(code.as_deref(), Some("PLAYER_NOT_AUTHORIZED"));
            assert_eq!(
                user_message.as_deref(),
                purchase_message_fixture()["errorMessages"]["PLAYER_NOT_AUTHORIZED"].as_str()
            );
        }
        error => panic!("expected structured purchase error, got {error:?}"),
    }
}

#[tokio::test]
async fn purchase_rejects_invalid_request_values_before_network_dispatch() {
    let client = PlatformClient::new();
    let mut invalid = vec![
        request("gcoin", "health-potion", "0"),
        request("gcoin", "health-potion", "0250000"),
        request("gcoin", "health-potion", "18446744073709551616"),
        request("USD", "health-potion", "250000"),
        request("gcoin", "bad item", "250000"),
    ];
    let mut invalid_id = request("gcoin", "health-potion", "250000");
    invalid_id.request_id = "not-a-uuid".into();
    invalid.push(invalid_id);
    let mut invalid_name = request("gcoin", "health-potion", "250000");
    invalid_name.name = " ".into();
    invalid.push(invalid_name);
    let mut invalid_name = request("gcoin", "health-potion", "250000");
    invalid_name.name = "x".repeat(161);
    invalid.push(invalid_name);
    let mut invalid_player = request("gcoin", "health-potion", "250000");
    invalid_player.player_id = " ".into();
    invalid.push(invalid_player);
    let mut invalid_player = request("gcoin", "health-potion", "250000");
    invalid_player.player_id = "player\u{0000}control".into();
    invalid.push(invalid_player);
    let mut invalid_player = request("gcoin", "health-potion", "250000");
    invalid_player.player_id = "player\u{0085}control".into();
    invalid.push(invalid_player);
    let mut invalid_player = request("gcoin", "health-potion", "250000");
    invalid_player.player_id = "p".repeat(129);
    invalid.push(invalid_player);

    for purchase in invalid {
        assert!(matches!(
            client.purchase(purchase).await,
            Err(SdkError::Validation(_))
        ));
    }
}

#[test]
fn purchase_wire_types_reject_caller_identity_and_principal_fields() {
    let original = serde_json::to_value(request("gcoin", "health-potion", "250000")).unwrap();
    for field in ["gameId", "roomId", "ownerId", "payerPrincipal"] {
        let mut request_json = original.clone();
        request_json[field] = json!("private");
        assert!(serde_json::from_value::<InGamePurchaseRequest>(request_json).is_err());
    }

    let response: Value = json!({
        "requestId": REQUEST_ID,
        "status": "PROCESSING",
        "payerPrincipal": "private",
    });
    assert!(serde_json::from_value::<InGamePurchaseResponse>(response).is_err());
}

#[tokio::test]
async fn purchase_rejects_mismatched_response_ids_and_private_fields() {
    let request = request("gcoin", "health-potion", "250000");
    let invalid_responses = [
        json!({
            "success": true,
            "data": { "requestId": "75d958f8-8931-47d7-ab6d-27e6a9c6293f", "status": "PROCESSING" }
        }),
        json!({
            "success": true,
            "data": { "requestId": REQUEST_ID, "status": "PROCESSING", "payerPrincipal": "private" }
        }),
        json!({
            "success": true,
            "data": { "requestId": REQUEST_ID, "status": "PROCESSING", "currency": "USD" }
        }),
        json!({
            "success": true,
            "data": {
                "requestId": REQUEST_ID,
                "status": "DECLINED_NO_DEBIT",
                "code": "private error",
                "userMessage": "Internal failure\ntrace"
            }
        }),
        json!({
            "success": true,
            "data": { "requestId": REQUEST_ID, "status": "PROCESSING" },
            "principalId": "private"
        }),
    ];

    for body in invalid_responses {
        let client = client_for_response(body).await;
        assert!(matches!(
            client.purchase(request.clone()).await,
            Err(SdkError::Serialization(_))
        ));
    }
}
