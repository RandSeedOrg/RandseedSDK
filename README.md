# RandSeed SDKs

This repository contains the public game-server SDKs, their shared room-host
protocol, examples, and cross-language compatibility fixtures. It does not
contain RandSeed's private platform services, Durable Objects, authentication,
or deployment implementation.

## Integrate a RandSeed game with AI

Copy this prompt into your coding assistant from your game's repository.

```text
Help me integrate or audit this game for RandSeed. Inspect its source,
lockfiles, and build to identify its deployment mode and installed SDKs.
Start with the public RandSeed Game Integration skill (documentation only).
https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
Use the installed npm @randseed/game-sdk types for the browser. For Node.js
servers, verify the public repository URL and reviewed commit in the game
lockfile and check the installed APIs and CLI. Open the relevant guides
relative to the skill URL.

From the game root, run the shared SDK adoption scan in
protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan. Use Node.js 20+,
a trusted reviewed SDK checkout, and the game's actual browser build directory
if available. You can use the script from an installed reviewed Git SDK when
present. If it is missing, use the separate checkout. If the scan is unavailable,
record UNVERIFIED and continue. Check missing marks against the game's needs
and record the installed SDK revisions separately from the scanner revision.

For a Room game, run doctor, validate, and integration with the CLI from the
SDK's protocol/room-preflight.md against my disposable local artifact with
synthetic data. Read RANDSEED_GAME_ID and PORT from the environment the
platform injects in deployed games. Never hardcode those values. Use private
Room opt-in only for a compatible host. Mark Room checks N/A for a static
single-player game without a Room. Use only authorized Sandbox or Preview
for target-host checks. Verify private Room delivery in Preview. Do not deploy.

Identify which data must survive restarts and releases, even if the game has
no storage calls. For platform.data, confirm GAME_DATA_STORE_ENABLED=true on
the target host and verify readback after a restart and a new release in the
same authorized Sandbox or Preview environment.
Classify each interface as required, recommended, or optional and explain
the impact if it is missing. Report PASS, FAIL, UNVERIFIED, or N/A with the
artifact version and redacted evidence. Block acceptance for required checks
that fail or lack evidence.
```

| What you need | Files to open |
| --- | --- |
| Pick the right workflow | [Game Integration skill](./protocol/game-integration/SKILL.md) · [raw skill on main](https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md) |
| Browser Game SDK and `RoomClient` | [`@randseed/game-sdk` on npm](https://www.npmjs.com/package/@randseed/game-sdk) · [public multiplayer migration guide](./protocol/ai-multiplayer-migration.md). Check the types exported by the package version resolved in your game's lockfile. See [startup and browser migration](./protocol/room-host-v1.md#startup-and-browser-migration). Browser observation defaults to v1. Opt in to `observationProtocol: 2` only in isolated Dev Preview with v2 admission enabled. The host’s Room Host HTTP v1 and optional Session Stream v1 contracts are independent of this browser setting. |
| Node.js Server SDK | [Git installation and migration](./node/README.md#install-from-github) · [authoritative Room example](./node/examples/authoritative-room.mjs) |
| Rust Server SDK | [Guide](./rust/randseed-game-sdk/README.md) · [authoritative Room example](./rust/randseed-game-sdk/examples/authoritative_room.rs) |
| Room Host protocol and checks | [Room Host v1](./protocol/room-host-v1.md) · [local preflight](./protocol/room-preflight.md) · [CLI source](./node/bin/room-check.mjs) · [SDK integration and Sandbox acceptance](./protocol/sdk-integration-self-check-prompt.md) |
| Assess interface requirements and persistence | [Interface priorities](./protocol/sdk-integration-self-check-prompt.md#interface-priorities) · [required persistence check](./protocol/game-data-integration.md#required-persistence-check) |

### Run the SDK adoption scan

From your game's root, use Node.js 20+ and a separate trusted, reviewed
RandseedSDK checkout that contains `protocol/sdk-adoption.mjs`.

```sh
node /path/to/reviewed-sdk/protocol/sdk-adoption.mjs --build-dir dist
```

Replace `dist` with the actual browser build directory inside the game root,
or omit `--build-dir` when there is no local build. An installed Server SDK at
a reviewed Git revision can also supply the script under
`node_modules/@randseed/server-sdk/protocol/`. If an older SDK lacks the script,
use the reviewed checkout. If the scan is unavailable, record `UNVERIFIED` and
continue the applicable checks.

The scanner reports the 13 implementation marks shared with the v18 deployment
workflow. Record the game's resolved SDK revisions and compare the scanner's
`workflowVersion` and `sourceSha256` with the workflow used for the build.
Creator sets the browser Agent SDK mark from the uploaded browser artifact.
These marks are advisory. Assess applicability from the game's needs even if a
mark is missing. The separate Node.js and Rust `gameData` hint leaves
applicability and host support `UNVERIFIED`. See the
[SDK adoption scan guide](./protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan).

On compatible Creator and Play versions, open **Publish → Version History**
when the Sandbox upload is ready. Open **View SDK implementation scan for this
build** on the row when available. Eligible full-stack rows also show the current
game data setting of the bound Sandbox host. If your game uses `platform.data`,
ask the host owner to set `GAME_DATA_STORE_ENABLED=true` when it shows disabled.
Reload Version History when the setting is unverified. Enabled confirms the
setting alone. Verify a synthetic save by reading it after a restart and again
from a new release in the same authorized environment. Sandbox remains usable
while you investigate these diagnostics. Follow the
[required persistence check](./protocol/game-data-integration.md#required-persistence-check).

### Run local Room preflight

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
| Node.js / TypeScript | [Node.js guide](./node/README.md) | `nodejs-22` / `nodejs-24` | Install from the public Git repository root at a reviewed full commit SHA. |
| Go | [`go/`](./go/) | `go` (shared `native` image) | `go get github.com/randseedorg/randseedsdk/go/roomhost@v0.1.0`; `go test ./...` |
| Rust | [Rust guide](./rust/randseed-game-sdk/README.md) | `rust` (shared `native` image) | Use a pinned Cargo Git dependency or a pinned checkout. |
| C# | [`dotnet/`](./dotnet/) | `dotnet-8` | `dotnet run --project dotnet/verification` |
| C++ | [`cpp/`](./cpp/) | `cpp` (shared `native` image) | See the CMake build instructions in [`cpp/README.md`](./cpp/README.md). |

Full-stack games declare `backend.runtime` (`rust`, `go`, `cpp`, `nodejs-22`, `nodejs-24`, or `dotnet-8`) and `backend.entrypoint` in `randseed.fullstack.json` and package their compiled Linux `x86_64` binary or single-file ESM bundle into `code.tar.gz` (`r2://runtime-packages/<gameId>/sha256-<sha256>.tar.gz`). The platform Play Worker mounts fixed base runtime images and executes the uploaded package inside an isolated non-root container without per-game Docker image builds or Worker redeployments.

The browser SDK owns its connection and observation acknowledgements, and
the Server SDK owns the container's Room Host transport.

The Creator Portal's server SDK summary is sourced from
[`metadata/gamecreator-server-sdk-guide.json`](./metadata/gamecreator-server-sdk-guide.json).
On each push to `main`, this repository uses short-lived GitHub Actions OIDC to
notify the matching dev, test, and production Creator Workers. Each Worker
verifies its environment-specific audience and source workflow, then uses its
own GitHub App to notify Gamecreator. Gamecreator fetches the guide data and
opens a pull request only when the displayed data changes. No PAT is stored in
this repository.

## Server SDK capabilities

- **Authoritative multiplayer lifecycle** across Node.js/TypeScript, Go, Rust,
  C#, and C++.
- **Deterministic VRF root seed and `ChaCha20Rng`** across all five backend
  SDKs (`options.randomSeed` + SHA-256 domain-separated `deriveSeed` + validated
  `{ seedHex, stream, wordPos }` JSON cursor snapshots), with `options.seed` and
  `Mulberry32` retained for legacy compatibility.
- **Stateful low-latency sessions** with checkpoint hydration and deterministic
  replay in the Node.js and Rust SDKs.
- **Room-host private per-seat views** in Node.js, Rust, and Go, with exact
  roster coverage, fail-closed validation, and no canonical-state fallback. Go
  support is HTTP lifecycle only; it does not add `/stream` or Agent APIs.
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
  contract](./protocol/in-game-purchase-messages-v1.md).
  No Shell confirmation or iframe wallet-balance synchronization is required.
  See the [Node.js purchase guide](./node/payment.md) and
  [Rust SDK guide](./rust/randseed-game-sdk/README.md). Including the SDK
  method does not enable payment dispatch on a host deployment.

### Where to find the concrete interfaces

Assign each interface a priority based on the game's needs and record the
consequence of omitting it. See [interface priorities](./protocol/sdk-integration-self-check-prompt.md#interface-priorities).

| Capability | Interface used by game code | Priority and impact |
| --- | --- | --- |
| Browser Room connection | The browser Game SDK's `RoomClient` receives authoritative state and sends player actions. | `required` for browser Room games. A failed connection can leave players without an initial snapshot or working actions. |
| Room lifecycle (all five languages) | Implement `GameServer` in [Node.js](./node/README.md), [`roomhost.GameServer`](./go/README.md), [`GameServer`](./rust/randseed-game-sdk/README.md), [`IGameServer`](./dotnet/README.md), or [`randseed::Game`](./cpp/README.md). These provide the manifest, init, tick, join/leave, and game-over callbacks, plus trusted commands where implemented. | `required` for Room games. Missing or broken core callbacks can prevent room startup, actions, or match completion. |
| Deterministic randomness (all five) | Use `ChaCha20Rng` and `deriveSeed` with the host-injected `options.randomSeed`. The platform obtains the VRF seed and game code consumes it through library APIs. | `required` when simulation or replay depends on seeded random outcomes. Replaying the same inputs can produce different results without deterministic randomness. |
| Session Stream (Node.js, Rust) | WebSocket `/stream` with `hydrate` and `step`. Tick results may include `actionResults`. See [Session Stream v1](./protocol/session-stream-v1.md). | `required` if the game relies on Stream for core gameplay or recovery. `optional` when HTTP covers those needs and Stream adds a lower-latency transport. |
| Result Units (all five) | Declare `resultDefinition` in the manifest and return `resultUnits` from lifecycle callbacks to emit validated result events. | `recommended` for secondary reporting. The reporting pipeline misses those events if the game omits the interface. |
| Game-owned data (Node.js, Rust) | `platform.data` reads and writes durable documents for the game and environment. The target host must have `GAME_DATA_STORE_ENABLED=true`. | `required` when used. Unavailable storage prevents durable loads and saves. A room-memory fallback can lose progress, inventory, and rankings on restart or release. |
| Agent integration (Node.js, Rust) | Host-facing `GameServer` callbacks and `/agent/capabilities`, `/agent/player-contract`, and `/agent/player-view`. | `optional` when Agent assistance is an enhancement. It adds features such as Copilot while baseline gameplay remains intact without it. |
| Room services (Node.js, Rust) | `PlatformClient` provides `sql`, `kvGet`/`kvPut`/`kvDelete`, `broadcast`, `send`, and `getPlayers`. Room storage scope is described below. | `required` when a core operation depends on a service. `recommended` when it supports secondary features, such as a status panel that would lose its live online-player list. |
| In-game purchases (Node.js, Rust) | `PlatformClient.purchase` submits a server-authored, room-scoped purchase and preserves stable platform codes and safe display messages. The host derives or verifies identities, and item fulfillment follows a separate flow. | `required` if core gameplay depends on purchases. `recommended` for a secondary shop whose offers would be unavailable. |

## Room-host protocol

All server SDKs implement the shared HTTP/JSON room lifecycle:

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
[Room Host Protocol](./protocol/room-host-v1.md#tick).

Configure integer limits satisfying `1 <= minPlayers <= maxPlayers <= 100`.
`minPlayers` is the assigned-player threshold at which the RandSeed platform
may start a match; `maxPlayers` is the room's seat capacity, not a required
fill target. If the roster must be a fixed size, set both values to that size.
A zero-player start is unsupported; a solo game uses `minPlayers: 1`.
Additional players can join after startup only while the game reports
`joinable: true` and seats remain below `maxPlayers`. Node.js, Rust, Go, and .NET
SDKs enforce manifest roster bounds at `/init`; C++ currently validates only
generic roster constraints. Gamecreator also enforces manifest bounds
platform-side; the platform owns matchmaking and startup timing. This start
threshold is separate from `wait_for_ready`, which coordinates the
existing roster between completed and next matches.

For startup, disconnect, reconnect, game-state retention, private views, and
next-match behavior, see
[Room lifecycle and recovery](./protocol/room-host-v1.md#room-lifecycle-and-recovery).
The host provides recovery mechanisms; game rules decide whether an offline
player waits, times out, or is removed. No general disconnect-wait policy is
currently exposed by the server SDK.

### Data continuity across releases

Room state and match carryover are not a cross-release data store. A new
runtime version does not automatically migrate an existing room's state,
history, rankings, or inventory. Store long-lived player/game data in an
explicit durable game-level service and define its identity, retention, schema
migrations, and old-data backfill. Result Units are an event contract, not a
statistics database or query API; verify archive commitment and query support
before relying on them for rankings. See
[Cross-release data continuity](./protocol/room-host-v1.md#cross-release-data-continuity).
The Node.js and Rust `PlatformClient` APIs expose host-mediated SQL and
key-value operations, but they are not automatically game-wide storage. In
the current Gamecreator host, `platform.db/sql` accesses the active GameRoom
Durable Object's database, while `platform.kv` is an ephemeral in-memory
room-local map. Neither is a cross-room leaderboard store. Result Unit archive
queries are platform-internal; the Server SDK does not expose a general
game-facing query API. Use only a game-level service explicitly documented by
the target host for cross-release data.

Assess persistence needs even if the source contains no storage calls. For
games using `platform.data`, have the deployment owner confirm
`GAME_DATA_STORE_ENABLED=true` on the target host and verify that a synthetic
record survives a restart and a new runtime release in the same authorized
Sandbox or Preview environment.
Local Room preflight leaves this target-host check `UNVERIFIED`. Missing
durable storage or missing verification blocks acceptance when the check
applies. Follow the [required persistence check](./protocol/game-data-integration.md#required-persistence-check).

Read the [version 1 protocol](./protocol/room-host-v1.md). Every language
implementation in this repository is tested against the shared
[room-host fixture](./protocol/fixtures/room-host-v1.json), including
deterministic `ChaCha20Rng`, `deriveSeed`, and legacy `Mulberry32` vectors.
Node.js, Rust, and Go also validate the same
[private-view vectors](./protocol/fixtures/room-host-private-v1.json). Result Unit
declarations and events are also validated
against the shared [Result Unit fixture](./protocol/fixtures/game-result-event-v1.json).
Stateful WebSocket recovery and action receipt behavior follow
[`Session Stream v1`](./protocol/session-stream-v1.md) and its shared
[stream fixture](./protocol/fixtures/session-stream-v1.json). Stable SDK error
codes and retryability are defined in the shared
[error fixture](./protocol/fixtures/sdk-error-codes-v1.json).
All server languages expose optional `resultDefinition` and `resultUnits`
fields; emitting an event does not itself persist or archive it.

The room host owns scheduling, authoritative persistence, player identity,
and recovery. Game code must calculate from the supplied state and context;
it must not run a separate authoritative timer or rely on process-global match
state. For verifiable randomness, the trusted room host injects one 256-bit
`random_oracle` VRF root seed per match via `options.randomSeed` (kept
confidential during live play and publicized after settlement); game containers
derive simulation streams locally with `ChaCha20Rng` / `deriveSeed` and do not
call VRF canisters directly.
