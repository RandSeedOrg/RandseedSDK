use axum::{routing::post, Json, Router};
use randseed_game_sdk::{
    GameDataAggregate, GameDataAggregateMetric, GameDataAggregateOperator, GameDataFieldType,
    GameDataFilter, GameDataFilterOperator, GameDataQuery, GameDataSchema, GameDataSort,
    GameDataSortDirection, PlatformClient, SdkError,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

#[tokio::test]
async fn game_data_v1_uses_versioned_shapes_and_sanitized_errors() {
    let router = Router::new()
        .route("/platform.data/schema", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["protocolVersion"], 1);
            assert_eq!(body["request"]["schema"]["compoundIndexes"][0][0], "season");
            assert_eq!(body["request"]["schema"]["compoundIndexes"][0][1], "score");
            if body["request"]["collection"] == "missing-data" {
                return (axum::http::StatusCode::OK, Json(json!({"success": true})));
            }
            (axum::http::StatusCode::OK, Json(json!({"success": true, "data": {"registered": true}})))
        }))
        .route("/platform.data/get", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["protocolVersion"], 1);
            if body["request"]["id"] == "missing-data" {
                return (axum::http::StatusCode::OK, Json(json!({"success": true})));
            }
            if body["request"]["id"] == "null-data" {
                return (axum::http::StatusCode::OK, Json(json!({"success": true, "data": null})));
            }
            (axum::http::StatusCode::OK, Json(json!({"success": true, "data": {"id": body["request"]["id"], "value": {"score": 7}, "revision": 3, "deleted": false}})))
        }))
        .route("/platform.data/mutate", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["protocolVersion"], 1);
            let mutation = &body["request"]["mutations"][0];
            let (id, revision) = if mutation["id"] == "alice" {
                assert_eq!(mutation["expectedRevision"], 3);
                ("alice", 4)
            } else {
                assert_eq!(mutation["id"], "precision");
                assert_eq!(mutation["expectedRevision"], 0);
                assert_eq!(mutation["value"]["score"].as_f64(), Some(1_000_000_000_000_000.5));
                ("precision", 1)
            };
            (axum::http::StatusCode::OK, Json(json!({"success": true, "data": {"idempotencyKey": body["request"]["idempotencyKey"], "items": [{"collection": "scores", "id": id, "revision": revision, "deleted": false}]}})))
        }))
        .route("/platform.data/query", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["protocolVersion"], 1);
            if body["request"]["collection"] == "error" {
                return (axum::http::StatusCode::CONFLICT, Json(json!({"success": false, "code": "DATA_REVISION_CONFLICT", "message": "private backend details"})));
            }
            assert_eq!(body["request"]["where"][0]["field"], "season");
            assert_eq!(body["request"]["where"][0]["op"], "eq");
            assert_eq!(body["request"]["orderBy"]["field"], "score");
            (axum::http::StatusCode::OK, Json(json!({"success": true, "data": {"items": [], "nextCursor": null}})))
        }))
        .route("/platform.data/aggregate", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["protocolVersion"], 1);
            assert_eq!(body["request"]["scanLimit"], 100);
            (axum::http::StatusCode::OK, Json(json!({"success": true, "data": {"value": 7.0, "scanned": 1}})))
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    let mut map = HashMap::new();
    map.insert(
        "platform.data".to_owned(),
        format!("{}/platform.data/", base),
    );
    let data = PlatformClient::with_vhost_map(map).data();
    let schema = GameDataSchema {
        version: 1,
        fields: BTreeMap::from([
            ("score".to_owned(), GameDataFieldType::Number),
            ("season".to_owned(), GameDataFieldType::Number),
        ]),
        indexes: vec!["score".to_owned()],
        compound_indexes: vec![["season".to_owned(), "score".to_owned()]],
    };
    data.register_schema("scores", &schema).await.unwrap();
    let missing_data = data.get("scores", "missing-data").await.unwrap_err();
    assert!(
        matches!(missing_data, SdkError::PlatformData { status: 200, ref code } if code == "GAME_DATA_INVALID_RESPONSE")
    );
    assert!(
        data.get("scores", "null-data").await.unwrap().is_none(),
        "an explicit null data member remains valid for a missing record"
    );
    let missing_schema_data = data
        .register_schema("missing-data", &schema)
        .await
        .unwrap_err();
    assert!(
        matches!(missing_schema_data, SdkError::PlatformData { status: 200, ref code } if code == "GAME_DATA_INVALID_RESPONSE")
    );

    let record = data.get("scores", "alice").await.unwrap().unwrap();
    assert_eq!(record.revision, 3);
    let receipt = data
        .put("write-1", "scores", "alice", 3, json!({"score": 8}))
        .await
        .unwrap();
    assert_eq!(receipt.items[0].revision, 4);
    let precision_receipt = data
        .put(
            "write-precision",
            "scores",
            "precision",
            0,
            json!({"score": 1_000_000_000_000_000.5}),
        )
        .await
        .unwrap();
    assert_eq!(precision_receipt.items[0].revision, 1);
    let query = GameDataQuery {
        collection: "scores".into(),
        filters: vec![GameDataFilter {
            field: "season".into(),
            op: GameDataFilterOperator::Eq,
            value: json!(4),
        }],
        order_by: Some(GameDataSort {
            field: "score".into(),
            direction: GameDataSortDirection::Desc,
        }),
        limit: 10,
        cursor: None,
    };
    assert!(data.query(&query).await.unwrap().items.is_empty());
    let aggregate = GameDataAggregate {
        collection: "scores".into(),
        filters: vec![],
        metric: GameDataAggregateMetric {
            op: GameDataAggregateOperator::Sum,
            field: Some("score".into()),
        },
        scan_limit: 100,
    };
    assert_eq!(data.aggregate(&aggregate).await.unwrap().value, Some(7.0));
    let invalid = GameDataQuery {
        collection: "error".into(),
        filters: vec![],
        order_by: None,
        limit: 1,
        cursor: None,
    };
    let error = data.query(&invalid).await.unwrap_err();
    assert!(
        matches!(error, SdkError::PlatformData { status: 409, ref code } if code == "DATA_REVISION_CONFLICT")
    );
    assert!(!error.to_string().contains("private backend details"));
    assert!(!error.retryable());
    assert_eq!(error.platform_data_code(), Some("DATA_REVISION_CONFLICT"));
    assert!(!SdkError::PlatformData {
        status: 503,
        code: "GAME_DATA_DISABLED".into()
    }
    .retryable());
    assert!(!SdkError::PlatformData {
        status: 507,
        code: "DATA_CAPACITY_REACHED".into()
    }
    .retryable());
    assert!(!error.creator_message().contains("private backend details"));
    assert!(matches!(
        data.query(&GameDataQuery {
            limit: 101,
            ..invalid
        })
        .await,
        Err(SdkError::Validation(_))
    ));
}

#[tokio::test]
async fn disabled_game_data_response_explains_the_required_host_setting() {
    let calls = Arc::new(AtomicUsize::new(0));
    let host_calls = Arc::clone(&calls);
    let router = Router::new().route(
        "/platform.data/get",
        post(move |Json(body): Json<Value>| async move {
            host_calls.fetch_add(1, Ordering::Relaxed);
            let code = if body["request"]["id"] == "disabled" {
                "GAME_DATA_DISABLED"
            } else {
                "GAME_DATA_UNAVAILABLE"
            };
            (
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"success": false, "code": code, "message": "private backend details"})),
            )
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/platform.data", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let data =
        PlatformClient::with_vhost_map(HashMap::from([("platform.data".into(), endpoint)])).data();

    let error = data.get("scores", "disabled").await.unwrap_err();
    assert!(matches!(error, SdkError::PlatformData { status: 503, .. }));
    assert_eq!(error.platform_data_code(), Some("GAME_DATA_DISABLED"));
    assert!(!error.retryable());
    assert_eq!(calls.load(Ordering::Relaxed), 1);
    for message in [error.to_string(), error.creator_message()] {
        assert!(message.contains("Durable game data is unavailable."));
        assert!(message.contains("GAME_DATA_STORE_ENABLED=true on the target host"));
        assert!(
            message.contains("Data kept only in room memory can be lost on restart or release.")
        );
        assert!(!message.contains("private backend details"));
    }

    let unavailable = data.get("scores", "unavailable").await.unwrap_err();
    assert_eq!(
        unavailable.platform_data_code(),
        Some("GAME_DATA_UNAVAILABLE")
    );
    assert!(unavailable.retryable());
    assert_eq!(
        unavailable.to_string(),
        "Game data request failed (HTTP 503, GAME_DATA_UNAVAILABLE)."
    );
    assert!(!unavailable
        .creator_message()
        .contains("GAME_DATA_STORE_ENABLED"));
    assert_eq!(calls.load(Ordering::Relaxed), 2);
}
