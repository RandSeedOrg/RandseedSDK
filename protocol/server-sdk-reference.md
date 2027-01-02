# RandSeed Server SDK reference

For a game integration, start with the [SDK adoption scan](./sdk-integration-self-check-prompt.md#sdk-adoption-scan).

## Run local Room preflight

In a reviewed RandseedSDK checkout with Node.js 20+ and port `8080` free, run
`npm ci` from the repository root. Set a synthetic local ID and start one
server. The Rust example also requires Rust and Cargo.

```sh
export RANDSEED_GAME_ID=local-game PORT=8080
# Node.js example
node node/examples/authoritative-room.mjs
# For the Rust example, use this command instead
# cargo run --locked -p randseed-game-sdk --example authoritative_room
```

In a second terminal at the same checkout root, use the same ID and port.

```sh
export RANDSEED_GAME_ID=local-game PORT=8080
node node/bin/room-check.mjs doctor
node node/bin/room-check.mjs validate
node node/bin/room-check.mjs integration
```

For game acceptance, start your own disposable entrypoint or unpacked runtime
artifact instead of an SDK example. Use synthetic players and options without
credentials or real player data. If your installed SDK includes the CLI, use
`./node_modules/.bin/randseed-room` with the same subcommands. In deployed games,
read `RANDSEED_GAME_ID` and `PORT` from the environment injected by the platform.

Local preflight covers health, identity, manifest, and lifecycle. Target-host
compatibility stays `UNVERIFIED` until checked in authorized Preview with the
actual game artifact. For a private Room, confirm the host sends the active
roster through Join, Leave, assigned-seat rejoin, and the final empty roster,
and delivers only each authenticated recipient's view. A host that omits the
required roster blocks release.

## Supported server languages & Fixed Runtimes

| Language | SDK location | `backend.runtime` | Install and verify |
| --- | --- | --- | --- |
| Node.js / TypeScript | [Node.js guide](../node/README.md) | `nodejs-22` / `nodejs-24` | Install from the public Git repository root at a reviewed full commit SHA. |
| Rust | [Rust guide](../rust/randseed-game-sdk/README.md) | `rust` (shared `native` image) | Use a pinned Cargo Git dependency or a pinned checkout. |

Go, .NET/C#, and C++ are **To be supported**. Each directory contains source,
examples, and compatibility guidance for existing integrations. See the
[Go](../go/README.md), [.NET/C#](../dotnet/README.md), and [C++](../cpp/README.md)
reference guides.

Full-stack games declare `backend.runtime` and `backend.entrypoint` in
`randseed.fullstack.json`. Use a runtime from the table for new projects.
Existing manifests may use the `go`, `dotnet-8`, or `cpp` runtime identifiers.
Package the compiled Linux `x86_64` binary or single-file ESM bundle into
`code.tar.gz` (`r2://runtime-packages/<gameId>/sha256-<sha256>.tar.gz`). The
platform Play Worker mounts fixed base runtime images and executes the uploaded
package inside an isolated non-root container without per-game Docker image
builds or Worker redeployments.

The browser SDK owns its connection and observation acknowledgements, and
the Server SDK owns the container's Room Host transport.

The Creator Portal's server SDK summary is sourced from
[`metadata/gamecreator-server-sdk-guide.json`](../metadata/gamecreator-server-sdk-guide.json).
On each push to `main`, this repository uses short-lived GitHub Actions OIDC to
notify the matching dev, test, and production Creator Workers. Each Worker
verifies its environment-specific audience and source workflow, then uses its
own GitHub App to notify Gamecreator. Gamecreator fetches the guide data and
opens a pull request only when the displayed data changes. No PAT is stored in
this repository.

## Server SDK capabilities

The supported Node.js/TypeScript and Rust SDKs provide the following capabilities.

- **Authoritative multiplayer lifecycle** for room startup, ticks, joins,
  leaves, and match completion.
- **Exact Lobby entry authorization (Node.js only).** A compatible host can
  call `POST /authorizeLobbyEntry` after initialization. The read-only game
  callback returns a decision from committed state and verified entry
  context. The host retains the final admission decision. See the
  [wire contract](./room-host-v1.md#optional-nodejs-lobby-entry-authorization).
- **Deterministic VRF root seed and `ChaCha20Rng`** (`options.randomSeed` +
  SHA-256 domain-separated `deriveSeed` + validated
  `{ seedHex, stream, wordPos }` JSON cursor snapshots), with `options.seed` and
  `Mulberry32` retained for legacy compatibility.
- **Stateful low-latency sessions** with checkpoint hydration and deterministic
  replay in the Node.js and Rust SDKs.
- **Room-host private per-seat views** with exact roster coverage and fail-closed
  validation. The host delivers each view only to its authenticated recipient.
- **Agent contracts and action receipts** remain Node.js and Rust capabilities.
- **Versioned Result Units and metrics** for round, stage, and match outcomes.
- **Structured failures** in Node.js and Rust with stable error codes,
  retryability, and sanitized callback errors.
- **Optional Agent contracts** for capability discovery and recipient-specific
  player views in Node.js and Rust.
- **Host-mediated room services** in Node.js and Rust through `PlatformClient`:
  SQL, key-value storage, broadcasts, direct messages, and online player data.
- **Server-side in-game purchases** in Node.js and Rust through
  `PlatformClient.purchase`. This API is for trusted room-server code, not the
  browser SDK or game iframe. A `POSTED` receipt confirms payment, not item
  fulfillment; delivery uses the separate durable room outbox/acknowledgment
  flow. Node and Rust preserve platform error codes and safe player-facing
  messages (with shared SDK defaults when the host omits copy) so game servers
  can privately relay them to the purchasing player. See the [purchase message
  contract](./in-game-purchase-messages-v1.md).
  No Shell confirmation or iframe wallet-balance synchronization is required.
  See the [Node.js purchase guide](../node/payment.md) and
  [Rust SDK guide](../rust/randseed-game-sdk/README.md). Including the SDK
  method does not enable payment dispatch on a host deployment.

### Where to find the concrete interfaces

Assign each interface a priority based on the game's needs and record the
consequence of omitting it. See [interface priorities](./sdk-integration-self-check-prompt.md#interface-priorities).

| Capability | Interface used by game code | Priority and impact |
| --- | --- | --- |
| Browser Room connection | The browser Game SDK's `RoomClient` receives authoritative state and sends player actions. | `required` for browser Room games. A failed connection can leave players without an initial snapshot or working actions. |
| Room lifecycle | Implement `GameServer` in [Node.js](../node/README.md) or [Rust](../rust/randseed-game-sdk/README.md). These provide the manifest, init, tick, join/leave, and game-over callbacks, plus trusted commands where implemented. | `required` for Room games. Missing or broken core callbacks can prevent room startup, actions, or match completion. |
| Deterministic randomness | Use `ChaCha20Rng` and `deriveSeed` with the host-injected `options.randomSeed`. The platform obtains the VRF seed and game code consumes it through library APIs. | `required` when simulation or replay depends on seeded random outcomes. Replaying the same inputs can produce different results without deterministic randomness. |
| Session Stream (Node.js, Rust) | WebSocket `/stream` with `hydrate` and `step`. Tick results may include `actionResults`. See [Session Stream v1](./session-stream-v1.md). | `required` if the game relies on Stream for core gameplay or recovery. `optional` when HTTP covers those needs and Stream adds a lower-latency transport. |
| Result Units | Declare `resultDefinition` in the manifest and return `resultUnits` from lifecycle callbacks to emit validated result events. | `recommended` for secondary reporting. The reporting pipeline misses those events if the game omits the interface. |
| Game-owned data (Node.js, Rust) | `platform.data` reads and writes durable documents for the game and environment. The target host must have `GAME_DATA_STORE_ENABLED=true`. | `required` when used. Unavailable storage prevents durable loads and saves. A room-memory fallback can lose progress, inventory, and rankings on restart or release. |
| Agent integration (Node.js, Rust) | Host-facing `GameServer` callbacks and `/agent/capabilities`, `/agent/player-contract`, and `/agent/player-view`. | `optional` when Agent assistance is an enhancement. It adds features such as Copilot while baseline gameplay remains intact without it. |
| Room services (Node.js, Rust) | `PlatformClient` provides `sql`, `kvGet`/`kvPut`/`kvDelete`, `broadcast`, `send`, and `getPlayers`. Room storage scope is described below. | `required` when a core operation depends on a service. `recommended` when it supports secondary features, such as a status panel that would lose its live online-player list. |
| In-game purchases (Node.js, Rust) | `PlatformClient.purchase` submits a server-authored, room-scoped purchase and preserves stable platform codes and safe display messages. The host derives or verifies identities, and item fulfillment follows a separate flow. | `required` if core gameplay depends on purchases. `recommended` for a secondary shop whose offers would be unavailable. |

## Node.js exact Lobby entry availability

[RandseedSDK #65](https://github.com/RandSeedOrg/RandseedSDK/pull/65) added
`GameServer.authorizeLobbyEntry` at Git revision
[`b09be937`](https://github.com/RandSeedOrg/RandseedSDK/commit/b09be937b2e60f3bb8250d53eb76fc091bd275be).
Pin a reviewed revision containing that callback and verify the target
host enables exact entry for the game release. The callback is required
once enabled. A missing callback, timeout, or invalid decision denies
entry. Run the [Node.js guide's contract checks](../node/README.md#optional-authorization-for-exact-lobby-entry)
on the actual server package and verify host admission separately.

## Room-host protocol

The supported server SDKs implement the shared HTTP/JSON room lifecycle.

| Interface | Capability |
| --- | --- |
| `GET /manifest` | Game metadata, options schema, player-view mode, and Result Unit definitions. |
| `GET /health` | Server health and runtime identity. |
| `POST /init` | Initialize a match from host-authenticated players and options. |
| `POST /tick` | Apply one authoritative tick using host-supplied inputs, commands, and elapsed match time. |
| `POST /onPlayerJoin` / `POST /onPlayerLeave` | Update game state for joins, reconnects, and departures. |
| `POST /isGameOver` | Evaluate terminal state, summary, and next-match policy. |
| `POST /onCommand` | Apply a trusted room-host command. |
| `WebSocket /stream` (Node.js, Rust) | Stateful `hydrate` and `step` lifecycle with recovery, replay, private views, and action results. |
| `GET /agent/capabilities` (optional, Node.js/Rust) | Declare supported Agent protocols and modes. |
| `GET /agent/player-contract` (optional, Node.js/Rust) | Declare per-seat Agent view and action schemas. |
| `POST /agent/player-view` (optional, Node.js/Rust) | Produce a recipient-specific view for the trusted host. |

### Opt in to guarded admission v2 and trusted tick time

On a host that supports this contract, Node games declare
`guardedHumanActionsVersion: 2` and the nonempty action list in `manifest()`.
Their existing `tick(ctx, state, players)` reads `ctx.serverTimeMs` when present.
Rust games override `GameServer::guarded_human_actions_v2()` to return the
action names and `GameServer::tick_with_server_time(req, server_time_ms)` to
read the sample. Typed games override the same manifest method on
`TypedGameServer` and `step_typed_with_server_time(ctx, state, view_ctx,
emit_views, server_time_ms)`. The default callbacks delegate to the existing
methods.

For example, store a round's `deadlineMs` in game state. On the first tick
after sleep, compare that deadline to the supplied host sample. If it has
passed, close the round and invalidate its guard before evaluating the queued
action. Reject an obsolete guard without applying the action. With no sample,
retain the game's explicitly chosen legacy timing policy; never substitute
the process clock. The time is delivered to the tick callback only, after
Stream lifecycle callbacks and before `isGameOver`. A Node game can start its
tick callback with:

```ts
const now = ctx.serverTimeMs;
if (state.phase === "open" && now !== undefined && now >= state.deadlineMs) {
  state = { ...state, phase: "expired", actionGuard: null };
}
// Without a trusted sample or an explicit historical policy, reject deadline-dependent actions by ID. Never use the process clock.
// Evaluate actions against the updated phase and report each outcome.
```

The same callback receives the supplied time over HTTP, live Stream, and
Stream replay.

### Tick and command callbacks

The `/tick` callback receives the current state and a host-generated context:
`tick` is the non-negative tick number, `inputs` contains each player's JSON
`data` (and optional epoch-millisecond `timestamp`), `commands` contains
trusted host commands, and `elapsedSeconds` is cumulative match time derived
from host ticks. Use this supplied context rather than wall-clock time or
process-global match state. When returning per-player views, the request
includes the active `players` roster so the SDK can validate exact coverage.

Trusted commands use the separate `/onCommand` callback; they are not player
inputs. Tick and command callbacks return the updated state and may also return
broadcasts, private player views, joinability changes, and completed Result
Units. For the exact request and response shapes, see the
[Room Host Protocol](./room-host-v1.md#tick).

Configure integer limits satisfying `1 <= minPlayers <= maxPlayers <= 100`.
`minPlayers` is the assigned-player threshold at which the RandSeed platform
may start a match; `maxPlayers` is the room's seat capacity, not a required
fill target. If the roster must be a fixed size, set both values to that size.
A zero-player start is unsupported; a solo game uses `minPlayers: 1`.
Additional players can join after startup only while the game reports
`joinable: true` and seats remain below `maxPlayers`. The supported SDKs enforce
manifest roster bounds at `/init`. Gamecreator also enforces those bounds and
owns matchmaking and startup timing. This start threshold is separate from
`wait_for_ready`, which coordinates the existing roster between completed and
next matches.

For startup, disconnect, reconnect, game-state retention, private views, and
next-match behavior, see
[Room lifecycle and recovery](./room-host-v1.md#room-lifecycle-and-recovery).
The host provides recovery mechanisms; game rules decide whether an offline
player waits, times out, or is removed. No general disconnect-wait policy is
currently exposed by the server SDK.

### Data continuity across releases

The Player Shell's browser save slots have a separate contract. See the
[SDK storage overview](../README.md#data-continuity-across-releases) for the
browser API and its Public, Private Preview, and Sandbox boundaries.

Room state and match carryover are not a cross-release data store. A new
runtime version does not automatically migrate an existing room's state,
history, rankings, or inventory. Store long-lived player/game data in an
explicit durable game-level service and define its identity, retention, schema
migrations, and old-data backfill. Result Units are an event contract, not a
statistics database or query API; verify archive commitment and query support
before relying on them for rankings. See
[Cross-release data continuity](./room-host-v1.md#cross-release-data-continuity).
The Node.js and Rust `PlatformClient` APIs expose host-mediated SQL and
key-value operations, but they are not automatically game-wide storage. In
the current Gamecreator host, `platform.db/sql` accesses the active GameRoom
Durable Object's database, while `platform.kv` is an ephemeral in-memory
room-local map. Neither is a cross-room leaderboard store. Result Unit archive
queries are platform-internal; the Server SDK does not expose a general
game-facing query API. GameArchive history and replays describe individual
matches and do not initialize another Room or populate game documents.

Use [`platform.data`](./game-data-v1.md) for explicitly authored server documents
shared across Rooms and runtime releases of the same game and full environment.
The game owns its document keys and schema compatibility.

Assess persistence needs even if the source contains no storage calls. For
games using `platform.data`, have the deployment owner confirm
`GAME_DATA_STORE_ENABLED=true` on the target host and verify that a synthetic
record survives a restart and a new runtime release in the same authorized
Sandbox or Preview environment.
Local Room preflight leaves this target-host check `UNVERIFIED`. Missing
durable storage or missing verification blocks acceptance when the check
applies. Follow the [required persistence check](./game-data-integration.md#required-persistence-check).

Read the [version 1 protocol](./room-host-v1.md). Every language
implementation in this repository is tested against the shared
[room-host fixture](./fixtures/room-host-v1.json), including
deterministic `ChaCha20Rng`, `deriveSeed`, and legacy `Mulberry32` vectors.
Node.js, Rust, and the Go reference implementation also validate the same
[private-view vectors](./fixtures/room-host-private-v1.json). Result Unit
declarations and events are also validated
against the shared [Result Unit fixture](./fixtures/game-result-event-v1.json).
Stateful WebSocket recovery and action receipt behavior follow
[`Session Stream v1`](./session-stream-v1.md) and its shared
[stream fixture](./fixtures/session-stream-v1.json). Stable SDK error
codes and retryability are defined in the shared
[error fixture](./fixtures/sdk-error-codes-v1.json).
The shared protocol defines optional `resultDefinition` and `resultUnits`
fields. Verify persistence or archival independently of event emission.

The room host owns scheduling, authoritative persistence, player identity,
and recovery. Game code must calculate from the supplied state and context;
it must not run a separate authoritative timer or rely on process-global match
state. For verifiable randomness, the trusted room host injects one 256-bit
`random_oracle` VRF root seed per match via `options.randomSeed` (kept
confidential during live play and publicized after settlement); game containers
derive simulation streams locally with `ChaCha20Rng` / `deriveSeed` and do not
call VRF canisters directly.
