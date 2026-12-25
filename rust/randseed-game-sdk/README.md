# RandSeed Game Server SDK for Rust

The `randseed-game-sdk` crate helps Rust games implement the RandSeed room-host
HTTP/JSON protocol. It provides typed lifecycle contracts, an Axum router and
server runner, deterministic `ChaCha20Rng` and `derive_seed` (plus legacy
`Mulberry32`), replay data helpers, and a client for host-provided platform
services.

The room host owns scheduling, persistence, player identity, and recovery.
Implement authoritative game logic as calculations from the supplied state
and tick context; avoid process-global match state, wall-clock time, operating
system randomness, and unrecorded network responses.

In `GameManifest`, configure integer limits satisfying
`1 <= minPlayers <= maxPlayers <= 100`. `minPlayers` is the minimum number of
assigned players required before the RandSeed platform can start a match.
Zero-player starts are unsupported; a solo game uses `minPlayers: 1`.
`maxPlayers` must be at least `minPlayers` and is the room's seat-capacity
limit, not a lobby fill target. For
example, `minPlayers: 2, maxPlayers: 4`
may start with two assigned players and leave two seats open. Set both values
to the same number when the game requires an exact roster size. After startup,
additional seats are admitted only while the game reports `joinable: true` and
the roster is below `maxPlayers`.

Use the [SDK interface levels](../../docs/sdk-interface-levels.md) for
required callbacks, optional helpers, version gates, and verification.
Choose either the `GameServer` runner or the typed runner. Verify the
selected runner and host before depending on private rosters, Stream
recovery, or other opt-in contracts.

## Requirements

- Rust 2021 edition
- A RandSeed room host implementing [Room Host Protocol v1](../../protocol/room-host-v1.md)

## Install from GitHub

Add the official Git dependency to your game's `Cargo.toml`:

```toml
[dependencies]
randseed-game-sdk = { git = "https://github.com/RandSeedOrg/RandseedSDK.git" }
```

Review the actual Git source and full revision in `Cargo.lock` and commit
both files. You can specify `rev` with a reviewed full commit when the game
needs an explicit pin. Run `cargo build --locked` on trusted source before
verifying the packaged executable. The optional `sdk` preflight capability
checks supported Cargo declarations and lockfile evidence without building
or starting the game. Complex workspace and local path cases require
manual evidence. See the [quality guide](../../protocol/quality/README.md).

For local development with a pinned SDK checkout, use
`{ path = "../RandseedSDK/rust/randseed-game-sdk" }` with the actual local
path. Implement `GameServer` and call `run_game_server(game, port).await` in an
async entrypoint. The SDK owns HTTP and Stream transport. Use `PlatformClient`
for host-provided room services. Reconcile uncertain outcomes before retrying
a non-idempotent action.

For hosting, set `backend.runtime` to `"rust"` and package the compiled
Linux x86_64 executable at the configured entrypoint. Check the executable
from the final package with [Room preflight](../../protocol/room-preflight.md).

## Private room-host player views

For a new private Room on a compatible host, set
`player_view_mode: Some(PlayerViewMode::Private)` in `GameManifest`. Implement
`GameServer::active_roster_v1(&self) -> bool` to return `true` and start the
server with `run_game_server(game, port).await`. This opt-in is on `GameServer`.
The `TypedGameServer` runner does not expose it. The SDK emits
`activeRosterVersion: 1` without adding a field to `GameManifest`. Omitting
the opt-in selects legacy host behavior and fails private CLI readiness.

The projection schema is independent. In private mode the wire schema version
defaults to v1 when omitted, and the Rust SDK emits `playerViewSchemaVersion: 1`
explicitly. The schema field requires private mode. Other versions, `null`
declarations, and `playerViewMode: "public"` are invalid. A public manifest
omits all three private fields.

Public wire manifest:

```json
{
  "title": "Room Counter",
  "version": "1.0.0",
  "minPlayers": 2,
  "maxPlayers": 4,
  "tickRateHz": 5,
  "persistentTable": false
}
```

A valid `options_schema` is a JSON Schema object or boolean; the SDK checks
its wire shape but does not evaluate it against match options. For example,
add this to `GameManifest`:

```rust
options_schema: Some(serde_json::json!({
    "type": "object",
    "properties": { "mode": { "type": "string", "enum": ["casual", "ranked"] } },
    "additionalProperties": false
})),
```

Opted-in private wire manifest emitted by this SDK:

```json
{
  "title": "Hidden Hand",
  "version": "1.0.0",
  "minPlayers": 2,
  "maxPlayers": 4,
  "tickRateHz": 5,
  "persistentTable": false,
  "playerViewMode": "private",
  "playerViewSchemaVersion": 1,
  "activeRosterVersion": 1
}
```

The host initializes the active roster from `MatchConfig.players` and sends
the current `players` on private `/tick` and `/onCommand`. Join and Leave
carry the resulting roster. A Leave removes the player from the active roster
and retains their assigned seat, which a later Join can reactivate. After
final Leave, the host sends `players: []` and the game returns `playerViews: {}`.
Request-context methods (`tick_ext`, `on_player_join_ext`,
`on_player_leave_ext`, and `on_command_ext`) retain this validated roster. Return an exact
`player_views` map on each state transition. The server validates exact roster
coverage, JSON values, a 64 KiB limit per serialized view and a 1 MiB limit for
the entire serialized map. Missing, malformed, missing-key, extra-key, or
oversized projections fail closed.

The returned `state` remains canonical and is visible only to the trusted Room
host. Build each view for its recipient and exclude every opponent-private
field, hidden random state, and other non-recipient secret. The host must route
only the entry matching the authenticated recipient; never fall back to
canonical state or another seat view. The SDK cannot infer whether a game
callback classified every field correctly. Do not expose lifecycle endpoints
to browsers.

For deployment, `run_game_server` and `run_typed_game_server` read the actual
platform-assigned RandSeed Game ID from `RANDSEED_GAME_ID`. Direct router
callers pass that platform value to `create_game_router`; there is no invented
fallback ID. IDs must match `^[A-Za-z0-9_-]{1,64}$`. The examples listen on
`PORT` or `8080`, and bind `0.0.0.0`. Check both routes on the actual port:

```sh
curl --fail http://127.0.0.1:8080/health
curl --fail http://127.0.0.1:8080/manifest
```

`/health` checks the process and valid platform Game ID; `/manifest`
independently validates game configuration. A healthy process does not prove
that the manifest is valid or that platform routing is enabled.

Before release, verify the resolved SDK version and confirm that the selected
host accepts the capability, sends the active roster, and delivers only each
recipient's view in authorized Preview. Older hosts can omit the required
roster and cause `400 WRONG_ROSTER`. Keep release blocked on an incompatible
host and preserve private validation.

## Authoritative Agent player views

Implement `GameServer::agent_player_contract` and
`GameServer::project_agent_player_view` to expose a versioned per-seat
projection. The SDK provides host-to-container `GET /agent/player-contract` and
`POST /agent/player-view`, shared action/receipt/lease types, and an explicit
Skill `wait` decision. The projection endpoint is for the trusted Room host;
it does not authorize a browser or prove that game-authored field visibility is
correct. This crate provides the projection contract only; room authorization,
per-seat delivery, action receipts, Skill dispatch, and release admission are
platform responsibilities and are not implemented by the crate.

## Run the cooperative counter example

The crate includes a complete public `GameServer` implementation in
[`examples/cooperative_counter.rs`](examples/cooperative_counter.rs). Run it
from this directory in the SDK checkout:

```sh
RANDSEED_GAME_ID=local-game PORT=8080 cargo run --locked --example cooperative_counter
```

For your own game, set the same local variables and use `cargo run --locked`
from the game project or run its built executable.

It listens on `0.0.0.0:8080` by default. Set `PORT` to override the port. The
example demonstrates deterministic tick processing, player lifecycle events,
trusted reset commands, and a match-ending policy.

## Run the authoritative private Room template

Start from the [authoritative Rust example](./examples/authoritative_room.rs)
for private per-player projections, strict options validation, action receipts,
and a terminal policy. With Rust and Cargo installed and port `8080` free,
run it from the SDK repository root:

```sh
RANDSEED_GAME_ID=local-game PORT=8080 cargo run --locked -p randseed-game-sdk --example authoritative_room
```

From a second terminal at the SDK repository root, use Node.js 20+ for the
preflight CLI:

```sh
npm ci
export RANDSEED_GAME_ID=local-game PORT=8080
node node/bin/room-check.mjs doctor
node node/bin/room-check.mjs validate
node node/bin/room-check.mjs integration
```

Use the same commands against your own disposable executable or unpacked
artifact on a dedicated local port, with synthetic players and options and
without credentials or real data. Where the CLI is installed locally, use
`./node_modules/.bin/randseed-room` with the same subcommands. The checks cover
local health, identity, manifest, and lifecycle, including rejoin and the empty
roster. The target host remains `UNVERIFIED`. See
[Room preflight](../../protocol/room-preflight.md).

See the [multiplayer migration guide](../../protocol/ai-multiplayer-migration.md)
and [Sandbox acceptance guide](../../protocol/sdk-integration-self-check-prompt.md).

## Explicit game-owned data (Game Data protocol v1)

`PlatformClient::data()` exposes the typed game-owned document API. The current
Gamecreator host gate `GAME_DATA_STORE_ENABLED` remains off by default, so this
SDK source API does not promise that any deployment has enabled the service.
`DataPlugin` is separate and remains disabled. The host derives game ID and the
full environment from verified room admission; a game cannot choose scope.
Records are shared across rooms and runtime releases of the same game and
environment, while games and public/preview/sandbox plus dev/test/production
environments remain isolated.

When you use `platform.data()`, confirm `GAME_DATA_STORE_ENABLED=true` on the target
host. Saves kept only in room memory can disappear on restart. Gather code
evidence and verify synthetic readback after a restart and from a new release.
See the [SDK adoption scan](../../protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan)
and the [required persistence check](../../protocol/game-data-integration.md#required-persistence-check).

The feature is forward-only: game code must explicitly write new records. It
does not import Room SQLite/snapshots/KV, old Result Units, Blackjack archives,
legacy client boards, profiles, principals, or R2 replay data. A store call and
a Room transition are separate Durable Object operations, not one transaction;
a callback is not a durable outbox. Use deterministic idempotency keys and
retry the same payload after transient failures. Exact committed-transition
mirroring is not available in this stage.

```rust
use randseed_game_sdk::{
    GameDataFieldType, GameDataFilter, GameDataFilterOperator, GameDataQuery,
    GameDataSchema, GameDataSort, GameDataSortDirection, PlatformClient, SdkError,
};
use serde_json::json;
use std::collections::BTreeMap;

async fn save_and_read(platform: &PlatformClient) -> Result<(), SdkError> {
    let data = platform.data();
    let schema = GameDataSchema {
        version: 1,
        fields: BTreeMap::from([
            ("season".into(), GameDataFieldType::Number),
            ("score".into(), GameDataFieldType::Number),
            ("label".into(), GameDataFieldType::String),
        ]),
        indexes: vec!["score".into()],
        compound_indexes: vec![["season".into(), "score".into()]],
    };
    data.register_schema("seasonScores", &schema).await?;
    let prior = data.get("seasonScores", "player-summary").await?;
    data.put(
        "match-42/player-summary",
        "seasonScores",
        "player-summary",
        prior.map(|record| record.revision).unwrap_or(0),
        json!({"season": 2026, "score": 1200, "label": "final"}),
    ).await?;
    let page = data.query(&GameDataQuery {
        collection: "seasonScores".into(),
        filters: vec![GameDataFilter {
            field: "season".into(),
            op: GameDataFilterOperator::Eq,
            value: json!(2026),
        }],
        order_by: Some(GameDataSort {
            field: "score".into(),
            direction: GameDataSortDirection::Desc,
        }),
        limit: 50,
        cursor: None,
    }).await?;
    let _next_cursor = page.next_cursor;
    Ok(())
}
```

This compound query requires the ordered pair `["season", "score"]`: one
`season == X` equality filter followed by ascending or descending `score`, with
document ID as stable tie-breaker. Same-field indexed queries and unfiltered
ID listing are supported; arbitrary cross-field filters, multiple predicates,
joins, offset paging, and arbitrary SQL are not. Aggregates support `count`,
`sum`, `min`, `max`, and `avg` with at most one single-index filter and an
explicit scan limit no greater than 1,000. Unsupported plans and limit
exceedance are errors, never unbounded scans. Numeric sums and averages use
exact binary64 accumulation and final nearest-even rounding; unsafe integer
results return an error. JSON integers outside JavaScript’s safe-integer range
are rejected. Rust preserves negative-zero sign in documents; numeric indexes
treat negative and positive zero as equal.

Writes use CAS revisions and deletion tombstones. Recreate with the tombstone
revision. An atomic `mutate` batch is limited to 25 unique records; retrying the
same idempotency key and payload returns the prior receipt, while changing the
payload conflicts. Schema upgrades are additive; older releases can re-register
unchanged declarations and omit later sparse fields. Do not newly index an
existing unindexed string field, since older long values could violate the
index bound. The [Game Data v1 protocol](../../protocol/game-data-v1.md)
documents exact errors and quotas.

Game-owned caps include 64 KiB per document, 512 KiB per write request, 100
records per query page, 32 collections and 8,192 live documents per scope,
16,384 stored records including tombstones per scope, and 128 MiB live serialized
data per scope. Each collection supports at most 32 fields, 16 single-field and
16 compound indexes. Across environments, an Archive supports 128 game-declared
indexes and 16,384 normalized index entries. Each scope retains at most 4,096
receipts for 30 days and 4,096 cursors for 15 minutes; room rate is 120 requests
per minute and tracked rooms are capped at 10,000 per scope.

## In-game purchases

`PlatformClient.purchase` sends a typed, camelCase purchase request through
the current room's `platform.payments` host. Game code supplies only a stable
UUID request ID, room-scoped player ID, product ID and name, `gcoin` or
`bonus`, and a positive canonical uint64 `amount_atomic` string.

```rust
use randseed_game_sdk::{
    InGamePurchaseRequest, InGamePurchaseResponse, PlatformClient, SdkError,
};

async fn buy_item(
    platform: &PlatformClient,
    player_id: &str,
) -> Result<InGamePurchaseResponse, SdkError> {
    platform.purchase(InGamePurchaseRequest {
        request_id: "9d04c330-532d-4c44-92f8-07e5f426aa70".into(),
        player_id: player_id.into(),
        item_id: "health-potion".into(),
        name: "Health Potion".into(),
        currency: "gcoin".into(),
        amount_atomic: "250000".into(),
    }).await
}
```

One currency unit contains six decimal places, so `"250000"` is 0.25 units.
Keep the amount as a string, without leading zeroes, and reuse the same
`request_id` and product fields for every retry of the same purchase.

The request forbids caller-supplied game or room IDs, owner identity, and any
Principal; the room/Creator path verifies and derives that identity. A
`POSTED` receipt may include a public `gameId`, but no Principal is exposed in
the response. A `PROCESSING` response acknowledges submission; an immediate
`POSTED` receipt confirms payment only. It does not grant the item: the
separate durable fulfillment event and acknowledgment flow is the grant
boundary.

Handle [`PAYMENT_FULFILLED`](../../protocol/payment-fulfillment-v1.md) in
your authenticated `on_command` or `on_command_ext` callback. Call
`decode_payment_fulfilled_command(&command)?` to obtain the optional typed
`PaymentFulfilledEvent`. Validate the active game and the saved Room-scoped
purchase intent, including recipient, SKU, currency and amount. The host
validates the original Room. Only compare `event.room_id` to a trusted host ID
in the same Durable Object namespace. SDK `MatchConfig` does not supply it.
Games with match-specific entitlements also check the saved match binding.
On a compatible host, pass the immutable event and recipient-owned puts in
`GameDataPaymentGrantRequest` to `platform.data().commit_payment_grant(&request).await?`.
Use declared flat scalar fields and current expected revisions. The
[durable grant proof](../../protocol/payment-grant-v1.md) commits with the
inventory and returns the original receipt on replay. Read the inventory for
current game state. An unavailable or uncertain commit leaves the original
order for recovery. Player presence does not decide which orders complete.

From the SDK checkout, run the synthetic fulfillment and purchase tests with
`cargo test --locked -p randseed-game-sdk --test payment_grant_contract --test payment_fulfillment --test platform_payment`.
Adapt the tests to construct your actual `GameServer` with isolated storage
and fake purchase and grant transports. Deliver the fixture via
`/onCommand`, reconstruct the game against the same storage, and deliver the
same command again. Assert that the saved event and inventory change appear
once and that wrong player, Room, or product bindings cannot change inventory.
This Rust test supplies separate offline evidence when the CLI's Node payment
driver cannot load the Rust handler.

Purchase responses may carry a stable platform `code` and a platform-authored
`user_message`. Failed HTTP requests return `SdkError::PlatformPurchase` with
the HTTP status and any safe code/message; raw platform `error` text is not
forwarded. If a valid platform message is absent, the SDK fills
`user_message` from the shared
[in-game purchase message mapping](../../protocol/in-game-purchase-messages-v1.md).
Game servers can relay only `request_id`, status, code, and `user_message` to
the purchasing player through `PlatformClient::send`, then display the message
or localize by code in the iframe. Never turn a transport error or unresolved
status into a claim that the player was not charged.
`SdkError::PlatformPurchase` exposes `http_status`, `code`, and
`user_message`; its `retryable()` helper applies only to retries with the same
request ID and identical product fields. No Shell confirmation or wallet-
balance synchronization is part of this flow.

```rust
use randseed_game_sdk::{InGamePurchaseRequest, PlatformClient, SdkError};
use serde_json::json;

async fn relay_purchase_feedback(
    platform: &PlatformClient,
    player_id: &str,
    request: InGamePurchaseRequest,
) -> Result<(), SdkError> {
    let request_id = request.request_id.clone();
    let feedback = match platform.purchase(request).await {
        Ok(result) => json!({
            "type": "purchase.feedback",
            "requestId": request_id,
            "status": result.status,
            "code": result.code,
            "userMessage": result.user_message,
        }),
        Err(SdkError::PlatformPurchase { code, user_message, .. }) => json!({
            "type": "purchase.feedback",
            "requestId": request_id,
            "code": code,
            "userMessage": user_message,
        }),
        Err(error) => return Err(error),
    };
    platform.send(player_id, feedback).await?;
    Ok(())
}
```

`purchase.feedback` is game-owned messaging, not a platform wire event. Send
it privately to the purchasing player; the iframe may show the safe message as
a toast and use the code for localized copy. A transport error still needs an
uncertainty message and same-ID reconciliation.

## Result Units

Declare a versioned `GameResultDefinition` in `GameManifest`, then return
`GameResultEvent` values from any lifecycle transition. A match may emit
multiple rounds, laps, stages, or a match result without requiring one winner
or a generic score. The language-independent contract and event example are
in the [Result Unit protocol](../../protocol/room-host-v1.md#result-units-and-metrics)
and [shared fixture](../../protocol/fixtures/game-result-event-v1.json).
Use `validate_game_result_units` to check a transition; use
`GameResultEvent::validate_against` to check event metrics against a definition.

The server validates event structure, but it does not persist or deliver the
outbox. The trusted room host must validate the published definition, match,
roster, source identity, and archive receipt. Keep event IDs stable across
retries; corrections are append-only events.

## Developer-initiated callback benchmark

`run_serial_benchmark` measures an async callback serially in the current Rust
process. It accepts 1 through 100 samples, uses `std::time::Instant`, and
returns only the sample count and nearest-rank p50/p95 durations in
milliseconds. Successful callback values are discarded; callback errors are
returned unchanged inside `SerialBenchmarkError::Callback`. The helper does not
log or send telemetry, contact a room or network, or measure room RTT/action
latency. Use only deterministic callbacks with isolated fixtures and no
external side effects; never repeat real room mutations. See the
[room sync performance guide](../../protocol/room-sync-performance.md) for the
Node/Rust comparison and measurement-layer distinctions.

## Protocol and determinism

- Each request body is limited to 1 MiB. Match sequence numbers, ticks, and
  optional tick timestamps follow the protocol's safe-integer limits.
- Session Stream hydration requires the active roster. Per-player views must
  exactly cover that roster; private-view manifests fail closed on missing
  views. See the [Session Stream v1 protocol](../../protocol/session-stream-v1.md)
  and its shared fixture.
- Protocol failures expose stable error codes, retryability, and creator
  guidance from the [shared error fixture](../../protocol/fixtures/sdk-error-codes-v1.json).
- Lifecycle methods must calculate outcomes from the state and context they
  receive so a room host can replay them after recovery.
- `ChaCha20Rng` and `derive_seed` / `derive_seed_strs` / `derive_seed_hex`
  provide cross-language 20-round ChaCha20 randomness matching
  `rand_chacha::ChaCha20Rng` from the host-injected 256-bit VRF root seed
  (`options.random_seed`), with validated JSON-safe `{ seedHex, stream, wordPos }`
  cursor snapshots (`ChaCha20State`, `MAX_SAFE_CURSOR`). `Mulberry32` (using
  JavaScript `ToInt32` seed conversion) remains available for legacy
  `options.seed` compatibility. Cross-language golden vectors are in
  [`tests/fixtures/room-host-v1.json`](tests/fixtures/room-host-v1.json).
- `PlatformClient` calls host services; do not make those calls a source of
  unrecorded authoritative simulation inputs.

`PlatformClient::get_players()` retains the original `PlayerInfo` contract with
only `player_id` and `joined_at`. For game-scoped display hints, call
`get_players_with_profiles()`, which returns `PlayerProfileInfo` with optional
`display_name`, `avatar_url`, and `is_game_creator` fields. Missing and `null`
optional fields both decode as `None`; unknown fields are ignored. Principal,
account, and other private metadata are not exposed by this typed API.

`is_game_creator` is a display hint only, not an authorization signal. Keep
authorization tied to trusted host-side identity and policy.

```rust
use randseed_game_sdk::{PlatformClient, SdkError};

async fn show_room_players(platform: &PlatformClient) -> Result<(), SdkError> {
    for player in platform.get_players_with_profiles().await? {
        let label = player.display_name.as_deref().unwrap_or(&player.player_id);
        let is_creator_hint = player.is_game_creator.unwrap_or(false);
        println!("{label} (creator hint: {is_creator_hint})");
    }
    Ok(())
}
```

Run the crate checks from this directory:

```sh
cargo fmt --check
cargo test
cargo package --list
cargo package
```
