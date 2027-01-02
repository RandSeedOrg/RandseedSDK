# RandSeed SDKs

<a id="supported-server-languages--fixed-runtimes"></a>

Build browser games with JavaScript or TypeScript. For real-time online play,
use a Node.js server in JavaScript or TypeScript, or a Rust server. 

<a id="upgrade-the-browser-sdk-for-the-player-shell"></a>
<a id="integrate-a-randseed-game-with-ai"></a>
<a id="deployment-preflight"></a>
<a id="run-the-cli-from-the-game-root"></a>

## Integrate the RandSeed SDK to Publish a Game

**Copy the prompt** and paste it after your game description in Google AI Studio,
Claude Code, Codex, or another coding assistant.

```text
Integrate RandSeed into the game described above. Follow the linked guides.
Preserve gameplay and player count. If online play has no specified count,
let one player start and others join. Static games can ship without a server.

Select only needed capabilities.
- Browser. Pin a verified, host-compatible @randseed/game-sdk release. Check the
  Play Worker and Player Shell for document-channel support. Await
  RuntimeClient.connect() and verify capabilities before enabling controls.
  Handle refusal or unavailability. Never access parent or top windows.
  Use mocks only in explicit local preview.
  For hosted games, let the SDK resolve the authenticated Shell origin. Omit
  RuntimeClientOptions.hostOrigin and use
  new AgentGameBridge(gameId, undefined, adapter) if Agent is enabled.
  Do not infer the Shell origin or read private host metadata. Starting with
  @randseed/game-sdk 0.19.0, the constructors reject non-undefined origin values.
  Keep Room and Archive baseUrl at the default ./ to preserve the current Play
  deployment path.
- Node. Before npm installs or updates @randseed/server-sdk, review the official
  Git commit, scripts, lockfile, and dependencies without executing them. Install
  the reviewed full SHA and verify the lock. Migrate retired npm registry
  Server SDK dependencies to the official Git repository. Preflight fails
  confirmed direct use of the retired registry distribution even without a quality plan.
- Rust. Verify the official SDK source and revision in Cargo.lock, then run
  cargo build --locked.
- Full-stack Room allocation. Where the deployment workflow supports
  room.allocationPolicy in randseed.fullstack.json, prefer "open" for Open Room.
  Use "matchmaking" for match-based grouping. Preserve explicit policies and
  legacy behavior. If overflow is needed,
  test maxPlayers + 1 identities on the target host. Verify the extra player
  joins a new room and an existing player rejoins their original room.
- Room entry. Auto-join only an explicitly shared room after authorization.
  For separate tables or duels, connect after the player chooses to join.
  Set numeric observationProtocol: 2 on RoomClient for verified v2 targets.
  Optionally record the verified target in randseed.quality.json using
  targetObservationProtocol: 2 for v2 or 1 for legacy v1. Omit the RoomClient
  observationProtocol option for verified v1 hosts. Fix conflicting code.
- Room readiness. Wait for connected status and an authoritative snapshot after
  joining or reconnecting. Warm only prepares a container. Disconnect on exit.
  Discard old connection events and scope private views to each seat. HTTP 202
  queues input. Mark completion only after a matching applied receipt. Clear
  pending on rejection or timeout, retain the action ID for reconciliation,
  and never blindly replay unresolved writes. Use serverTimeMs to expire phases
  before validation. Enable Guard v2 only when needed and verified on the deployed
  Play Worker and installed Server SDK. Verify promised data survives restart
  and release.
- Gameplay mode. Optionally declare randseed.gameplay.json. Choose state-based
  if a late action stays valid while game state and deadlines allow it,
  real-time if input must match the current tick, or hybrid for both.
  Verify the installed Browser SDK exports createGameplayAction and that the
  reviewed Server SDK, CLI and target host support the selected profile. Mark
  missing support UNVERIFIED. Use createGameplayAction on selected inputs. Verify
  data.action against dispatch and the state-based data.actionGuard against the
  authoritative guard even at the current tick. Test clocks and receipts with
  game-bound tests.
  Migrate only selected gameplay actions. Preserve unrelated claim, purchase,
  and fulfillment routes, identifiers, guards, and receipts. Review existing
  guarded manifest policies before changing admission. For an existing guarded
  action, preserve its type and guard and send data.action. This repair can
  use the installed SDK and existing manifest.
- Room coverage. Inventory actual player dispatch and classify state-based
  gameplay, strict-tick gameplay, and other routes. Capture accepted and stale
  or rejected inputs and check matching receipts and authoritative effects.
  Use only assigned match players in Result Units. Keep synthetic opponents
  in game state or the match summary. If the game promises history, verify a
  committed terminal match can be read back by the authorized player after
  refresh or restart. Distinguish failed reads from an empty history.
  Source review is bounded. Mark unresolved coverage UNVERIFIED and report
  redacted evidence. Verify archive delivery separately in authorized Preview.
- Wallet-dependent actions require verified authoritative balance. In cold-start,
  test stale or exhausted reads during pending writes, recovery after a fresh
  read, and net-zero batch cleanup. Keep unrelated actions on their existing paths.
- When showing Room players, prefer public roster displayName and avatarUrl.
  Match self by RoomClient allocation.playerId. Use fallbacks when unavailable.
  Count only the current roster and clear stale profile UI on session changes.
- If exact Lobby entry is enabled on a compatible Node Room host, implement
  the optional read-only GameServer.authorizeLobbyEntry(input, state) callback.
  The callback is Required once enabled. A missing callback, timeout, invalid
  decision, or false denies entry. Never fall back to a different Match.
  Decide from the committed game state and the host-verified entry context.
  Return only a boolean allowed field. Test listing and invitation entry,
  explicit denial, a repeated operation ID, and failure on the real HTTP route.
  With a reviewed CLI build that supports lobbyEntry, select room and lobbyEntry
  in a trusted local fixture's randseed.quality.json and run build preflight.
  Older pinned CLI builds can reject this capability. Leave it out of release
  configuration until the deployment workflow and hosted checks support it.
  The local check verifies HTTP and the decision shape. A valid false passes it.
  Keep game-specific authorization and host activation evidence separate.
  See https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/room-preflight.md#verify-an-opted-in-lobby-callback.
  Confirm host support before accepting this feature in Preview.

Implement the requested changes and commit them when authorized. Verify
the official CLI package and run from the trusted game root on Linux with
Git, tar and no production credentials. Check the Node.js requirements of the
CLI and game dependencies. Use the Node.js version in your deployment
workflow to reproduce its build. For an opted-in Node.js Room probe, use a
runtime that matches backend.runtime.
npx --yes @randseed/cli@latest preflight
Preflight runs game scripts from committed HEAD in a temporary copy.
If the environment lacks a trusted checkout, Git, commit permission, shell
access, or the required tools, continue authorized implementation where possible.
Report full preflight as UNVERIFIED, name the blocker, and give the next step
to run full preflight on the committed game in a trusted environment.

Verify your deployment workflow's final browser scan, including SDK, vendor and lazy chunks.
For Open Room, verify the final browser build includes the official RoomClient
membership transport in a module linked from root index.html as an entry or modulepreload.
Bind randseed.quality.json scenarios to game code with counted
assertions and synthetic data.
For a guardV2 preflight claim, select room and clock. Verify numeric
guardedHumanActionsVersion: 2 and the guarded action list on the staged server.
In clock, use guardV2.checkCase with one listed state-based action. Capture its original
guard, action ID, matching receipt, and before and after business effects.
Exercise delays of 100, 500, 1000, and 1500 ms, stale game state, and duplicate
delivery. For a timed action, verify rejection on the expiry tick. Use one
consistent optional evidence.policy for the actual game's validForMs and
idempotent behavior. Null validForMs means no deadline. When the window is
100 ms or shorter, also exercise immediate delivery. Test missing and
incorrect guards separately. Use the quality guide's migration example.
Treat missing local evidence as UNVERIFIED and conflicting evidence as FAIL.
For daily rewards and other calendar or cooldown actions, optionally select
authoritativeClock and clock. The server decides eligibility with ctx.serverTimeMs
and stores the grant and next eligibility together. Use a replayable input or
host fallback only after verifying its provenance and replay on the target.
Send intent from the client. Derive display time from a server sample and
resync when the app resumes. In clock, await authoritativeClock.checkAction
with a game-bound driver, and check boundary behavior, ignored client dates,
retry, restart, and any countdown. Follow the quality guide.
For data-dependent actions, exercise a successful read that arrives after
the callback budget. Advance normal recovery and keep concurrent reads
bounded. Accept only the current scope and revision. Confirm guard and
effect behavior through the actual browser executor and server handler.
Treat HTTP 202 as pending. Use the action ID observed on dispatch to
correlate the terminal receipt, and require a new explicit intent after
recovery. Put these checks in cold-start or slow-io, and check Room client
options and transport in multi-room.
For real purchases, select the purchases capability and payments scenario.
Use a static payments descriptor bound to the production purchase and
fulfillment handlers. Verify a stable requestId, zero grant on POSTED,
and an actual durable inventory update after trusted PAYMENT_FULFILLED.
On a compatible host, use platform.data.commitPaymentGrant in Node or
commit_payment_grant on the Rust Game Data client. Preserve the original
order, use recipient-owned puts, and verify the persisted asset effect and
matching receipt independently of player presence or browser notices.
Use a collection, id and path in the preflight inventory projection. A local
pass covers the supplied emulator. Verify deployed host support and durable
readback separately. The assets scenario covers statistics.
Payment evidence guide — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/quality/payments.md
Durable grant protocol — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/payment-grant-v1.md
Review warnings. A required source or Room observation check can stay
UNVERIFIED even when selected tests pass. That blocks acceptance. Fix the
reported source, add game-bound assertions, commit, and rerun the same preflight.
Report preflight scope, revision, and exit status when known. Use --json for
structured evidence. When findings are present, group them by category and keep
priority and blocking status. For each finding, report the file and line when
known, check evidence, repair steps, and verification scenarios, tools, and
acceptance criteria. Count each finding once. Use linked checks and fixes as
evidence, or use checks and fixes directly if findings are unavailable.
Mark missing evidence UNVERIFIED. Verify Room startup and reconnect in
authorized Preview separately. Do not deploy or publish.

Integration skill — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
Sandbox acceptance — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/sdk-integration-self-check-prompt.md
Browser SDK — https://registry.npmjs.org/@randseed%2fgame-sdk
Server Room Host HTTP API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-host-v1.md
Server Game Data API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-data-v1.md
SDK interface inventory — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/docs/sdk-interface-levels.md
Room preflight — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-preflight.md
Game quality preflight — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/quality/README.md
Gameplay modes — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/gameplay.md
```

## What the SDKs let you build

<a id="server-sdk-capabilities"></a>

| Capability | What it enables |
| --- | --- |
| **Player Shell integration** | Connect a browser game to the Shell runtime bridge. |
| **Authoritative multiplayer** | Match and reconnect with `RoomClient`; let the server own room startup, player actions, ticks, and match completion. Send private state only to its intended seat. |
| **Deterministic simulation and recovery** | Reproduce random outcomes with seeded RNG and recover room state using checkpoints and replay; Session Stream supports stateful low-latency updates. |
| **Game-owned data** | Save and read durable progression, inventory, or game-defined records through `platform.data` on an enabled host. |
| **Results and metrics** | Emit round, stage, or match outcomes through Result Units. Emitting results does not provide a game-facing leaderboard query. |
| **Game Agents** | Integrate single-player Agent features through the browser bridge or multiplayer assistance through server-side Agent contracts and recipient-specific views. |
| **Room services and purchases** | Broadcast or send messages, read the room roster, use room-scoped storage, and submit server-authored purchases where the host enables them. |

### Choose a gameplay mode

If a player's input arrives a little late, should it still count?

| Mode | When to choose it |
| --- | --- |
| `state-based` | Count the action while the game state and deadline still allow it. Think of a move in timed chess or a play in a turn-based card game. |
| `real-time` | Use input only for the current tick. Think of steering a kart. |
| `hybrid` | Use both rules in one game. For example, steering needs the current tick, while picking up an item depends on whether it is still available and reachable. |

Decide menu behavior, purchases, player count, and Room allocation separately.
On workflows that support `room.allocationPolicy`, Open Room is the default.
Preserve explicit policies and legacy behavior. Describe the input
rules in your game brief so your coding assistant can choose the mode. Record
it in the optional `randseed.gameplay.json` at the game root. See the
[gameplay mode guide](./protocol/gameplay.md#declare-the-mode-once).

## What your game needs

For a hosted browser game, use the SDK-managed Shell origin and keep Room and
Archive requests scoped to the current game deployment. Follow the
[managed Shell integration example](protocol/game-integration/SKILL.md#use-the-managed-shell-origin).

<a id="where-to-find-the-concrete-interfaces"></a>

Assign priority based on what **your game** promises, not on whether the SDK exposes a feature.

| Priority | How to decide | Example |
| --- | --- | --- |
| **Required** | Without it, the game cannot launch, complete a core operation, or retain data it promises to save. A failed or unverified required check blocks acceptance. | A Room game needs a working browser connection and server lifecycle. A game that promises persistent progression must verify its saves survive. |
| **Recommended** | Core play and promised data still work, but a secondary feature or useful data is missing. Record the impact and follow-up. | If Result Units are only used for post-match reporting, matches can finish without them, but the reporting pipeline receives no events. |
| **Optional** | An enhancement can be left out without losing core play, promised data, or a secondary feature the game relies on. | Sandbox connection diagnostics help investigate join failures without changing gameplay. |

Use the [SDK interface levels](./docs/sdk-interface-levels.md) for the
mode-specific requirements, omission consequences, and verification commands.
For every public SDK interface or contract change, update the inventory and
this README, including its copyable prompt, in the same PR. Follow the
[required SDK interface review skill](./.github/skills/sdk-interface-review/SKILL.md).

<a id="data-continuity-across-releases"></a>

### Storage scope and release continuity

| Data | Interface and scope |
| --- | --- |
| **Browser player saves** | The [browser SDK](https://www.npmjs.com/package/@randseed/game-sdk) exposes `runtime.storage.getProgress()`, `saveProgress()`, and `flush()` through the Player Shell. A slot belongs to an account or guest identity and game. Within a deployment environment, Public releases share the slot. Private Preview saves are scoped to the invited release SHA. Sandbox does not offer this interface. A queued save awaits cloud confirmation. |
| **Game-owned server documents** | [`platform.data`](./protocol/game-data-v1.md) shares explicitly written documents across Rooms and releases of the same game and full environment, such as `dev.preview`. Writes use expected revisions and idempotency keys. |
| **Current Room state** | [Room checkpoints and replay](./protocol/room-host-v1.md#cross-release-data-continuity) recover one Room's session within its runtime-version binding. Room SQL is scoped to that Room, and Room KV is ephemeral. A new Room or release does not automatically inherit an existing Room's state. |
| **Archived matches and results** | GameArchive stores match history, replay records, and Result Units. Gamecreator reserves Result Unit queries for [trusted internal services](./protocol/server-sdk-reference.md#data-continuity-across-releases). Match history and replay access follow the host's rules. |

Games using `platform.data` require `GAME_DATA_STORE_ENABLED=true` on the host. A memory fallback can lose saves after a restart or a new release.
On compatible Creator and Play versions, check **Publish → Version History** for the Sandbox host setting.
To verify `platform.data` continuity, read the same test document after a restart and a new release in the same environment. Follow the [required persistence check](./protocol/game-data-integration.md#required-persistence-check).

<a id="run-the-sdk-adoption-scan"></a><a id="run-local-room-preflight"></a><a id="room-host-protocol"></a><a id="tick-and-command-callbacks"></a>

- **Start an integration** · [Browser SDK](https://www.npmjs.com/package/@randseed/game-sdk) · [Browser multiplayer migration](./protocol/ai-multiplayer-migration.md) · [Node.js/TypeScript](./node/README.md#install-from-github) · [Rust](./rust/randseed-game-sdk/README.md)
- **Review an integration** · [AI skill](./protocol/game-integration/SKILL.md) · [SDK adoption scan](./protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan) · [Sandbox acceptance and evidence](./protocol/sdk-integration-self-check-prompt.md)
- **Work on a Room server** · [Server SDK reference](./protocol/server-sdk-reference.md) · [Gameplay modes](./protocol/gameplay.md) · [Room preflight](./protocol/room-preflight.md)
