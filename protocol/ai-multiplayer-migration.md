# AI-assisted multiplayer migration

This guide helps an AI coding assistant or game developer move a browser game
from client-owned simulation to an authoritative RandSeed room server. Keep
the migration incremental: preserve rendering and input UX in the browser,
move gameplay decisions and mutable match state to the server, and use the
browser `RoomClient` as the only client-to-room boundary.

Use [Node.js/TypeScript](../node/README.md) or [Rust](../rust/randseed-game-sdk/README.md)
for a new authoritative server. Go, .NET/C#, and C++ are **To be supported**.
For an existing integration, use its reference docs to verify the installed
SDK and target host.

The paired executable examples are
[`authoritative-room.mjs`](../node/examples/authoritative-room.mjs) and
[`authoritative_room.rs`](../rust/randseed-game-sdk/examples/authoritative_room.rs).
Both implement the same two-player score counter, options validation,
idempotent reconnect, action receipts, terminal policy, and private player
views.

### Migration checklist

1. **Inventory the current game.** List mutable state, actions, client-side
   validation, timers, randomness, save/load behavior, player-specific data,
   round boundaries, and game-over conditions. Mark every field as public,
   private-to-one-seat, or server-only.
2. **Define versioned JSON state.** Add an explicit `version` field and store
   everything needed to continue the match: board, turn, scores, roster,
   random seed/state, and private per-player values. Do not rely on module
   globals or browser storage as authoritative state.
3. **Move decisions to callbacks.** Map initialization to `init`, one
   deterministic simulation turn to `tick`, roster changes to
   `onPlayerJoin`/`onPlayerLeave`, and terminal checks to `isGameOver`.
   Commands are for trusted host operations, not player actions.
4. **Keep the browser as a renderer and input surface.** It may animate,
   predict cosmetic effects, and collect input. It must not choose the
   authenticated player ID, authoritative tick, roster, result, or private
   recipient. Submit actions through `@randseed/game-sdk`'s browser
   `RoomClient`; never call container `/tick`, `/init`, or `/stream` from the
   browser.
5. **Add privacy and recovery cases before switching traffic.** Use two
   different canary secrets, test both recipients, test reconnect and leave,
   restart from a checkpoint, and replay the exact ordered event log.
6. **Run the relevant checks.** Run the game's migration and recovery tests.
   Run [Room preflight](./room-preflight.md) against the game's own disposable
   server and verify the target deployment in authorized Preview.

### State and action mapping

Create a mapping table before editing:

| Existing browser game concept | Authoritative contract |
| --- | --- |
| New game / room setup | `init(config)`; validate options and initialize versioned JSON state |
| Browser state reducer / turn handler | `tick(ctx, state)`; consume only the host-sealed inputs for this tick |
| UI button or key binding | `TickInput.data`; validate its schema and return `actionResults` for supplied action IDs |
| Player joins or reconnects | `onPlayerJoin(playerId, state)`; treat an already-present ID as reconnect, not a second seat |
| Player disconnects or leaves | `onPlayerLeave(playerId, state)`; apply the game's offline rules and retain or remove the player's logical seat and private data in game state as appropriate |
| End-screen condition | `isGameOver(state)`; return a valid summary and `nextMatchPolicy` |
| Browser-specific hidden fields | Keep canonical data in server state, but project exactly one recipient-safe view per active seat |
| Save game / periodic checkpoint | Return boolean `persist`; the trusted room host owns durable snapshots and the replay journal |

Client-submitted data remains untrusted even when it has a valid action ID.
Action IDs provide correlation/idempotency metadata; they do not prove that the
action is legal or applied. A game should return `applied` or `rejected` for
each submitted action ID. Use a sanitized machine-readable code for a rejection
and avoid throwing for an ordinary illegal move.

#### Choose guarded or strict Room actions

For each human Room action, ask: **If this arrives one tick late and the
conditions the player confirmed have not changed, does it still express the
same intent?** Use `guardedHumanActions` only if you can state those conditions
explicitly and the authoritative game server can verify the snapshot's
`actionGuard` before applying any side effects. Keep the action strict if it
depends on an exact frame or you cannot define or verify its preconditions.
Do not opt in solely to reduce `409` responses. Before opting in, verify
support for the manifest field and action payload in the target host and
the resolved SDKs. Use strict actions when that support is unverified.

### Event ordering, reconnects, and replay

Wait for `RoomClient.connect()` to complete before enabling Room actions.
The browser SDK validates the first authoritative snapshot and acknowledges
first observation when the host requires it. Warming a runtime or receiving
a room assignment can precede readiness. Show matching and startup feedback
while the SDK connects. See [startup and browser migration](./room-host-v1.md#startup-and-browser-migration).

The room host owns tick scheduling. In a Session Stream step it validates the
message and projected roster, applies lifecycle events in their array order,
calls `tick` once, then evaluates `isGameOver`. A join event may represent a
reconnect. Make the join callback idempotent: update a seat only if it is not
already present, and refresh its view baseline either way. A leave event must
refer to an active seat. Inputs in the same step are checked against the roster
after those events.

The event does not distinguish a transient disconnect from a deliberate
departure. Retain the seat and game state when the rules allow reconnect;
otherwise apply a game-defined timeout or removal. Timers may continue while
the player is offline, and there is no general SDK disconnect-wait setting.
See [Room lifecycle and recovery](./room-host-v1.md#room-lifecycle-and-recovery).

Do not use `Date.now()`, `setInterval`, process-local counters, unseeded
randomness, or unrecorded network responses to determine gameplay. Use the
supplied tick and elapsed time, `ChaCha20Rng` / `deriveSeed` seeded from
`options.randomSeed` (or `mulberry32` for legacy `options.seed` compatibility),
and persist any `{ seedHex, stream, wordPos }` cursor in the checkpointed
canonical state without leaking `options.randomSeed` or raw PRNG keys to live
`playerViews` or broadcasts. `persist` requests a snapshot but does not choose
the host's durability tier or persist data by itself.

On restart, the host hydrates the game with the latest checkpoint and replays
each later committed tick exactly once in order. A replay gap, duplicate tick,
or replay after game over is a fatal `REPLAY_MISMATCH`. Do not truncate a
replay or invent missing inputs. Test that replay reaches the same state and
action results as uninterrupted execution.

### State versions and match options

Put a monotonically increasing state schema version in state. During rolling
deployments, support every persisted version that can still be restored, and
convert it with a deterministic migration before the next transition. If a
version is not supported, return a clear `INVALID_STATE` error and coordinate
a host-side reset or migration; never silently replace it with an empty state.

Declare a JSON Schema in `manifest.optionsSchema` for Creator tooling, then
validate actual option values in `init`. The SDK verifies that options are a
JSON object and validates `options.randomSeed` (64 lowercase hex characters),
`options.randomSeedIndex` (non-negative safe integer), and optional `options.seed`
(finite number), but it does not execute a game-specific JSON Schema validator.
Return `INVALID_OPTIONS` with a creator-facing correction when options cannot
initialize a match.

### Per-seat privacy

When each active seat needs its own projection, declare
`playerViewMode: "private"` and `activeRosterVersion: 1` and verify target
host support. In Rust, opt in through `GameServer::active_roster_v1`.
The optional `playerViewSchemaVersion` defaults to `1` independently.
Each transition must return `playerViews` keyed by the resulting active
roster. The final Leave and the following private tick use an explicit
`players: []` roster and return `playerViews: {}`. Reconnect can reactivate an
assigned seat without allocating a new one. The SDK rejects missing or extra
view keys. The host sends each view only to its authenticated recipient. See
[private room-host player views](./room-host-v1.md#private-room-host-player-views).

Treat view generation as an allow-list, not a copy-and-delete filter. Build
each player's object from public fields plus only that player's private fields.
Keep secrets, other players' hands, unrevealed random state, and hidden events
out of broadcasts and recipient views. Test canaries for every active seat.
The SDK can validate roster coverage and byte limits, but cannot infer whether
the game classified each field correctly.

The `/agent/player-view` endpoint is a separate host-to-container contract.
It does not replace live `playerViews`, authorize the browser, or prove that
the projection is semantically private.

### Terminal policy and errors

When `over` is true, return a summary with finite non-negative
`durationSeconds` and a supported `nextMatchPolicy` with a non-negative integer
`timeoutMs`. Supported modes are `auto_next_match`, `wait_for_ready`, and
`close_room`; browser-ready signaling for `wait_for_ready` is not part of this
protocol yet.

Use the shared
[`sdk-error-codes-v1.json`](./fixtures/sdk-error-codes-v1.json) taxonomy.
Invalid requests, options, state, roster, actions, callback failures, invalid
results, game-over policies, resource limits, tick gaps, and replay mismatches
have stable codes and retryability. Callback exceptions and panics are
sanitized; never put credentials, private state, or stack traces in an error.

### Example and preflight commands

Use [Room preflight](./room-preflight.md) against the game's runtime. Run the
following commands from the RandseedSDK repository root to validate SDK
changes or examples.

```sh
npm run sdk:preflight
cargo fmt --all -- --check
cargo test --manifest-path Cargo.toml -p randseed-game-sdk
```

The examples are illustrative implementations of the shared contract. They do
not implement room matchmaking, authentication, browser transport, database
persistence, archive delivery, payments, direct `random_oracle` canister calls,
or spectator authorization; those remain host/platform responsibilities.
