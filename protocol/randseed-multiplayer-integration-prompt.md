# @Randseed Multiplayer Integration Prompt

This English-language document is the single AI entry point for integrating a
RandSeed game and verifying its Sandbox deployment. It combines two workflows:
migrating an existing browser game to authoritative multiplayer, and auditing
an existing SDK integration and its deployed build. Inspect the actual game
repository and the user's request; do not assume a language, runtime, or task
mode.

## Choose a workflow

- **Migrate an existing browser game:** Follow [Part I](#part-i-migrate-a-browser-game-to-authoritative-multiplayer) to move gameplay authority to a RandSeed room server and run the migration preflight.
- **Integrate or audit an existing game:** Follow [Part II](#part-ii-sdk-integration-and-sandbox-acceptance) to identify the actual SDK/runtime and verify the requested integration or deployed Sandbox build.
- **Do both:** Complete Part I and its local checks first. Then use Part II to verify a Sandbox build only if one is deployed and the required access is authorized. If no deployed build or evidence is available, mark the affected checks `UNVERIFIED`. This document does not authorize deployment.
- **Static single-player games:** Do not add Room or server SDK requirements unless the game actually uses those capabilities. Mark non-applicable checks `N/A` and explain why.

Do not run an unrelated workflow just because it is included in this document.
The two parts have different goals: Part I is a migration playbook; Part II is
an integration and deployed-build acceptance prompt.

## Part I: Migrate a browser game to authoritative multiplayer

This guide helps an AI coding assistant or game developer move a browser game
from client-owned simulation to an authoritative RandSeed room server. Keep
the migration incremental: preserve rendering and input UX in the browser,
move gameplay decisions and mutable match state to the server, and use the
browser `RoomClient` as the only client-to-room boundary.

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
6. **Run the migration preflight.** Run `npm run sdk:preflight` and
   `cargo test --manifest-path Cargo.toml -p randseed-game-sdk --test stream_test`.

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

### Event ordering, reconnects, and replay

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

Declare `playerViewMode: "private"` when each active seat must receive a
recipient-specific projection. Every state transition must return
`playerViews` with exactly one key for each resulting active roster seat. The
host sends each map entry only to that authenticated seat. A missing or extra
key is an error; canonical state is never a fallback.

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

```sh
npm ci
npm run sdk:preflight
cargo fmt --all -- --check
cargo test --manifest-path Cargo.toml -p randseed-game-sdk
```

The examples are illustrative implementations of the shared contract. They do
not implement room matchmaking, authentication, browser transport, database
persistence, archive delivery, payments, direct `random_oracle` canister calls,
or spectator authorization; those remain host/platform responsibilities.

## Part II: SDK integration and Sandbox acceptance

Use this part when asked to integrate the current game with applicable RandSeed
SDKs, audit an existing integration, or verify the version actually deployed to
Sandbox. Inspect the game repository to identify its languages, frameworks,
SDKs, build configuration, and deployment mode. Do not assume a server language
or infer deployed behavior from source code, old examples, another game, or a
page that merely looks playable.

You may inspect and change the game repository when asked to integrate it. This
prompt does not authorize changes to RandSeed platform services, creation of
diagnostic endpoints, publishing SDK packages, deployment, or testing against
Public games or real-money flows.

### 1. Establish scope and deployment provenance

- Record the game source commit and inspect the actual lockfile(s), manifests,
  build scripts, and imports to identify the browser Game SDK and any server
  SDK. For a Git-based SDK dependency, record the resolved commit or reviewed
  tag; for a package dependency, record the lockfile-resolved version. Do not
  treat a version range, README, or workspace manifest alone as proof of the
  installed or deployed version.
- Record the relevant Server SDK and Room Host protocol versions, backend
  runtime, server manifest, Sandbox deployment ID, workflow run, and available
  frontend/backend artifact hashes. Verify these against the platform's
  authoritative deployment record and the resources actually loaded by the
  browser. Keep local source, built artifact, and deployed artifact distinct.
  If they cannot be tied together, mark the affected result `UNVERIFIED`.
- State each applicable dimension separately:
  - Game model: single-player, Room, or both.
  - Delivery: Static or Full-stack.
  - Browser capabilities: `RuntimeClient`, `RoomClient`, `AgentGameBridge`,
    or none.
  - Backend: absent or present; if present, identify its language and actual
    Server SDK from the repository.
- These dimensions are not substitutes for one another. Existing Static
  single-player games do not need a Room or backend. Mark non-applicable checks
  `N/A` and explain why.
- Use official documentation and types matching the resolved SDK/protocol
  versions. List conflicts between documentation, types, source, and deployed
  behavior; do not guess fields, silently relax validation, or call a
  development-only capability generally supported.

### 2. Audit the browser Game SDK (when applicable)

- **Static games:** Do not require an SDK when the game does not use RandSeed
  Shell capabilities. Verify only the capabilities the game actually uses.
- **`RuntimeClient`:** Distinguish the host capability handshake from gameplay
  readiness. `connect()` alone does not prove that the game is interactive.
  If the game opts into game readiness, verify that `markReady()` is sent only
  after the first playable screen can accept input. Check Sandbox capability
  availability, including storage, against the deployed contract.
- **`RoomClient`:** Verify that the client receives and validates the first
  authoritative snapshot and that the same SDK snapshot stream drives both
  rendering and actions. Identify any parallel `/state` fetch or other path
  that updates the UI without updating the snapshot used by SDK actions.
- For each critical action, trace **UI → browser SDK → platform gateway/Room
  Host → authoritative result → SDK snapshot/receipt → UI**. Record the
  initial request separately from its final outcome:
  - `sendInput` queue acceptance (`202` / `applied: false`) is not execution
    success and ordinarily has no per-input terminal receipt. Verify the
    expected state transition in a later authoritative snapshot; tick advance
    alone is not proof.
  - For `sendAction`, only the matching player-scoped `applied` receipt
    confirms execution. `rejected`, `unresolved`, a receipt timeout, or a
    network timeout is not success and must not trigger an automatic
    non-idempotent retry.
  - Record whether any retry came from the user, game code, browser SDK, or
    platform. State its trigger, limit, idempotency protection, and outcome.
- **`AgentGameBridge`:** If used, verify that declared Copilot/Autoplay/Follow
  capabilities match implementation. Check that observations contain only
  public state and the current player's own private state; do not expose other
  players' private data.

### 3. Audit the server SDK and Room contract (only when applicable)

- Use the SDK language and runtime discovered in the game repository. Check
  the matching official SDK guide, protocol, types, manifest, and build
  artifact; do not rely on a language-specific assumption or copy another
  game's implementation.
- **Authority and startup:** Verify which component owns HTML/assets, browser
  SDK initialization, room connection, server lifecycle, and the first usable
  snapshot. An iframe or API `200` response is not proof that the game started.
  For a Room game, the server owns canonical rules and mutations; the browser
  submits player intent, not replacement state, identity, score, or results.
- **Room state and lifecycle:** Check deterministic transitions, server-side
  validation against the authenticated roster and game rules, join/reconnect/
  leave behavior, recovery, and state migration where applicable. Do not
  introduce a separate authoritative timer, process-global match state, or
  unrecorded nondeterministic input.
- **Actions, conflict, and retry:** List each critical action and its expected
  terminal evidence. Distinguish a confirmed rejection, ordinary conflict,
  uncertain network outcome, queued request, and business rejection. Never
  treat a tick advance, HTTP `202`, generic `409`, or timeout as proof that a
  non-idempotent action did not execute.
- **Guarded actions (only if the deployed official contract defines them):**
  record the manifest declaration, exact request action name, and the
  authoritative source of the guard value. If that contract uses
  `data.actionGuard`, verify its documented format (including the 1–128 byte
  ASCII limit and allowed characters `A–Z`, `a–z`, `0–9`, `._:-`) and verify
  that the server atomically checks the required seat, turn, stage, or other
  preconditions before mutation. Test stale/changed guards for rejection with
  no side effect. If the deployed contract does not define this capability,
  mark it `N/A` and cite the contract; do not assume the field exists.
- Do not expose container lifecycle endpoints or internal streams to the
  browser. Do not add a diagnostic endpoint, polling loop, Worker binding, or
  platform behavior as part of this audit. Use only existing, documented, and
  authorized interfaces.

### 4. Verify the actual Sandbox experience and collect evidence

- Use an approved browser session or browser automation to exercise the actual
  Sandbox URL and deployed build. Browser evidence is required for the visible
  user path; API-only tests or mocked browser tests cannot establish that the
  deployed game works.
- Use an existing platform API only when it is documented and authorized for
  the current owner and Sandbox deployment. Use it for facts it can authoritatively
  prove, such as deployment/runtime status or a durable action receipt. Browser
  evidence proves what loaded and what the user saw; it does not prove hidden
  server work. API evidence does not replace browser interaction.
- Correlate browser and platform evidence with the same test-run identifier
  where one is available. Record timestamp, evidence source, deployed artifact
  identity, action name, request outcome, and final receipt/state evidence.
  If the platform provides no authorized source for a fact, mark it
  `UNVERIFIED`; do not invent an endpoint or infer a cause from a later symptom.
- Run only in an isolated Sandbox/test context. Do not test purchases, real
  money, or irreversible Public-game actions. Never include tokens, cookies,
  credentials, raw private snapshots, or another player's private data in
  reports.

| Scenario | Required evidence |
| --- | --- |
| First open, refresh, reconnect | HTML and entry JS load; actual browser SDK initialization; the applicable readiness signal or Room connection; first usable authoritative snapshot. A `200` alone is insufficient. |
| Each critical action (for example Sit or Deal) | Click once; capture the first request result, any retry and its initiator, the final receipt or authoritative state transition, and the visible UI result. Confirm the number of authoritative mutations. |
| Action after multiple ticks | Record the snapshot/condition used, submitted tick where applicable, first request result, and final outcome. Do not equate tick advance with action success. |
| Double click, disconnect, delayed receipt | Confirm immediate UI throttling and no duplicate side effect. An unknown outcome must not be shown as success or blindly resent. |
| Expired guard or changed business state | Only when the deployed contract defines guards: verify rejection and absence of side effects without weakening real conflict checks. |
| Multiple players / reconnect | Respect Sandbox's account and room limitations. Do not claim multiplayer acceptance from a single-owner Sandbox run; use an authorized multi-account Preview/test setup when required. |

### 5. Produce the acceptance report

- For each check, report only `PASS`, `FAIL`, `UNVERIFIED`, or `N/A`, with
  source location, command or browser evidence, timestamp, and deployment/
  artifact identity. No actual evidence means no `PASS`.
- For failures, include the game commit, SDK/protocol versions, Sandbox
  deployment ID, scenario, failure stage, action name, HTTP status/error code,
  expected tick when applicable, retry initiator/count, final receipt, and
  Cloudflare Ray ID if available. Do not include secrets or private state.
- Report separately:
  1. Whether a user can complete the action with one click.
  2. Whether the first request failed, or background retries/conflicts occurred.
- Attribute each issue to the game, platform, or missing evidence only when
  the collected evidence supports that attribution. A successful retry or
  recent deployment does not by itself prove the first request succeeded or
  identify the cause.
