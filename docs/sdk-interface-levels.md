# SDK interface levels

Use the game's intended features and its exact installed SDK versions to
classify interfaces. An optional SDK method becomes required when the game
depends on its result. A type being exported does not make it a feature the
game needs to implement.

| Level | How to apply it |
| --- | --- |
| **Required** | Core play, a selected mode's contract, or promised data depends on it. Acceptance remains open when it fails or evidence is missing. |
| **Recommended** | Baseline play and promised data still work. Record the lost reliability, operability, or secondary functionality and how to verify it. |
| **Optional** | The game can omit the enhancement while retaining its intended behavior. When it opts in, apply that interface's contract and verification checks. |

## Package and host boundaries

- **Browser** uses the public npm package `@randseed/game-sdk`. Check the
  exact package and lockfile in the built browser artifact. Verify the bundled
  declaration and runtime behavior through the target Player Shell. Updating
  the platform or registry does not upgrade a deployed game bundle.
- **Node.js/TypeScript server** uses `@randseed/server-sdk` from the root of
  this public Git repository. Discover a candidate on the default branch and
  review the exact commit before any install or update. Use its full SHA for
  the install. For existing default-branch declarations, verify the matching
  official source and exact commit in the lockfile before a locked build.
  The private root package's version is a placeholder. Confirm the built
  ESM entrypoint and declarations. [Node.js install guide](../node/README.md#install-from-github)
- **Rust server** uses the `randseed-game-sdk` crate. Use the official Git
  dependency on the default branch or specify a reviewed full revision.
  Commit the exact resolved source in Cargo.lock and verify the packaged
  Linux x86_64 executable. Local development path dependencies require
  separate evidence. [Rust install guide](../rust/randseed-game-sdk/README.md#install-from-github)
- These tables cover the supported Node.js and Rust server targets. Go, .NET,
  and C++ retain reference implementations for existing integrations. Check
  the [supported runtime list](../protocol/server-sdk-reference.md#supported-server-languages--fixed-runtimes)
  before selecting a new target.

The browser SDK is a separate package. `RuntimeClient` is required when the
game relies on Shell features such as display, progress storage, or owner
reports. `AgentGameBridge` is optional unless the game advertises
single-player Agent support. Archive reads use `fetchMatchReplay` and
`fetchPlayerMatchHistory` only when the game offers those views. Optional
browser integrations can be omitted when the associated feature is out of
scope. Use the actual [browser package documentation](https://www.npmjs.com/package/@randseed/game-sdk)
and declarations for the game's pinned version.

### Browser SDK document channel

The TypeScript/JavaScript `@randseed/game-sdk` 0.17.0 release requires a Play
Worker and Player Shell that support the document channel for Shell features.
Check publication and target-host support before upgrading. Previously
published legacy bundles can still connect to the upgraded Shell using the
legacy bridge. Static games with no Shell features can omit the SDK.

Starting with `@randseed/game-sdk` 0.19.0, both constructor declarations and
runtime checks require SDK-managed Shell origin resolution. Any explicit
value other than `undefined` throws during construction, even when it matches
the Shell origin. Existing bundles use the SDK that was bundled at build time.

| Interface | Level and when it applies | If omitted or incompatible |
| --- | --- | --- |
| `getRandseedGameId()` | **Optional**. Read the platform Game ID when the game needs it for configuration. Handle missing or conflicting metadata. | Clients can resolve the identity internally when supported. The helper may return `undefined`. |
| `getRandseedHostOrigin()` | **Optional**. Read the configured Shell origin from platform metadata or a recognized runtime hostname with a document channel. | The helper may return `undefined`. A configured origin alone gives no connection or capabilities. |
| `RuntimeClient` and its constructor | **Required** for Runtime Shell requests. Let the SDK resolve the Shell origin in a hosted game. | Standalone gameplay can continue without Runtime Shell features. |
| `RuntimeClientOptions.hostOrigin` | **Optional**. Omit it in new code. In 0.19.0 the only supported explicit value is `undefined`. | The SDK resolves the Shell origin. An absent or mismatched document channel leaves the connection unavailable. |
| `RuntimeClient.connect()` | **Required** before Runtime Shell requests or game readiness. Handle `RuntimeClientError.code` of `HOST_UNAVAILABLE` with an appropriate unavailable or retry state. | The Shell state and capabilities stay unavailable when the channel is absent or the handshake times out. |
| `RuntimeClientError.code` | **Recommended**. Use the stable code to distinguish unavailable, denied and cancelled operations. | The game must handle the failure without a specific recovery path. |
| Shell capability verification | **Required** for each opted-in feature that depends on a Shell capability. After connecting, verify that the host advertises the required capability before enabling the dependent control. | If the capability is missing or unverified, keep the dependent control unavailable. If the Shell returns `CAPABILITY_UNAVAILABLE`, update the control to show that the feature is unavailable. |
| `RuntimeClient.getCapabilities()` | **Recommended**. Read the host's advertised capabilities after connecting to check whether a selected feature can be enabled. | The game still needs to verify the required capability before enabling the dependent control. The Shell can refuse unsupported requests with `CAPABILITY_UNAVAILABLE`. |
| `RuntimeClientOptions.readinessMode` | **Required** when the game controls reveal. Set `"game"` to hold the cover until the interactive screen is ready. | The default is `"document"`, which permits reveal after the document loads. |
| `RuntimeClient.markReady()` | **Required** in game readiness mode. Call after connecting and rendering the first interactive screen. | The cover remains visible in game readiness mode. |
| `RuntimeClient.disconnect()` | **Required** when tearing down a Runtime integration. It removes the listener and cancels pending work. | A listener or pending request can outlive its owning game view. Explicitly disconnecting a pending handshake rejects it with `CLIENT_DISCONNECTED`. |
| `RoomClient.connect()` | **Required** for Room play. Wait for the first authorized snapshot. This can run independently of `RuntimeClient`. Shell-assisted session renewal requires a compatible host and a connected `RuntimeClient` for the same game with `room.refreshSession`. | Room input stays unavailable without an authorized snapshot. Shell-assisted renewal stays unavailable without the required capability. |
| `AgentGameBridge` and its constructor | **Required** for single-player Shell Agent support. In a hosted game use `new AgentGameBridge(gameId, undefined, adapter)` with the platform Game ID and a synchronous adapter. | Agent actions and observations are unavailable. |
| `AgentGameBridge.start()` | **Required** when enabling Agent on a compatible host. Starting the bridge is independent of `RuntimeClient`. | No Shell Agent messages arrive without registration and a compatible channel. |
| `AgentGameBridge.stop()` | **Required** when tearing down the game-side Agent bridge. It unregisters the listener and revokes control. | The listener or active session can outlive the game view. |

Use the pinned package's declarations and verify these behaviors in the target
Preview. Follow the build and artifact checks in the [upgrade guide](../README.md#upgrade-the-browser-sdk-for-the-player-shell).

## Room lifecycle and game modes

| Interface | Level and when it applies | If omitted or incompatible |
| --- | --- | --- |
| Browser `RoomClient` and first authoritative snapshot | **Required** for browser Room play. Call `connect()` for an authorized shared lobby or when the player chooses an on-demand room. Enable actions only when connected and after accepting the current connection's authoritative snapshot. | Waiting for another assigned player, startup, or reconnect keeps input disabled. |
| `RoomClient.warm()` | **Optional** before matching to prepare a container. A ready receipt covers container health. | The game can connect directly and wait through any cold start. |
| `RoomClient.status` and `RoomClientOptions.onStatusChange` | **Recommended** for connection and recovery feedback. Use the status with the current snapshot to gate actions. | An equivalent current-connection check is needed before allowing input. |
| `RoomClient.disconnect()` | **Required** on leave or teardown. Unsubscribe listeners and discard callbacks for the ended Room or session. | Pending work or a connection can outlive the view. |
| `RoomClient.allocation` | **Optional** getter for the active allocation. Use its `playerId` to associate the current player with a roster entry. Matching the authorized identity is **Required** when showing that player's platform profile. | Returns `undefined` before selection. Use a neutral fallback until current identity and roster are available. |
| `RoomClient.getPlayers()` and `RoomSnapshot.players` | **Optional** ways to read the current roster on a compatible host. Key each row by the required `RoomPlayer.playerId`. | The snapshot can omit its roster. `getPlayers()` may throw `CAPABILITY_UNAVAILABLE` when the roster is unavailable. |
| `RoomClient.onPlayersChanged()` and `RoomClientOptions.onPlayersChanged` | **Optional** ways to follow roster changes. Dispose the listener returned by the method and discard callbacks from an older session or Room. | No updates arrive through an omitted callback. Refresh from current snapshots if using those instead. |
| `RoomPlayer.displayName` and `RoomPlayer.avatarUrl` | **Optional** public display hints from the Room host. Use each available field and keep game stats separate. | Show a safe label, initials or generic icon when fields are unavailable. Guests and older hosts may omit them. The Shell has no pre-Room current-account profile interface. |
| `RoomPlayer.isGameCreator` | **Optional** public display hint. Use it for a creator badge if the game needs one. | False covers verified non-owners and Guests. An omitted value leaves status unknown. Authorize private reads and actions on the server. |
| `randseed.fullstack.json` `room.allocationPolicy` | **Optional** on v19 full-stack deployments. Prefer `"open"` unless the game specifies a policy. `"matchmaking"` selects ordinary matching for separately allocated rooms. Static games are outside this setting's scope. | Omitting the field or the `room` object selects `"open"` in v19. Invalid types or values fail configuration. Open Room requires target Play support and the browser transport check below. If play requires another room after `maxPlayers`, verify that behavior on the target host. |
| `RoomClientOptions.observationProtocol` | **Required** for a target that requires Room Observation v2 or where the game opts into v2 on a compatible host. Set the numeric value `2` on the active constructor and verify it in the served bundle. This requirement is independent of Room allocation policy and Guard v2. | Omit for a verified v1 host with first-observation ACK support. A v2-only host rejects omission before allocation with `ROOM_SDK_UPGRADE_REQUIRED`. An older host can reject v2. |
| Node `createGameServer` and `GameServer` | **Required** for a Node Room. Implement `manifest`, `init`, `tick`, `onPlayerJoin`, `onPlayerLeave`, and `isGameOver`. The SDK serves health and lifecycle routes. | The host cannot validate, start, advance, or finish the game. |
| Node `GameServer.authorizeLobbyEntry(input, state)` | **Optional** read-only decision. Required for games that opt into exact Lobby entry on a compatible host. The host invokes it after initialization. | An opted-in host denies exact entry when the callback or compatible runtime is unavailable, times out, or returns an invalid decision. |
| `LobbyEntryInput` and callback `state` | **Required** when the host requests a decision. The second argument is the current committed game JSON. Evaluate it without mutating it. | An incomplete or malformed request fails validation. |
| `LobbyEntryInput.playerId` | **Required** game-scoped actor ID from the host. | A missing or malformed ID fails validation. |
| `LobbyEntryInput.reference` | **Required** opaque Lobby Match reference. | A missing or malformed reference fails validation. |
| `LobbyEntryInput.operationId` | **Required** stable ID for one entry request. Preserve it on retry. | A missing or malformed ID fails validation. |
| `LobbyEntryInput.invitation` and `LobbyEntryInvitation` | **Optional** context for a verified invitation. The host omits it for entry from a listing. | With no invitation context, evaluate the request as entry from a listing. Invalid supplied context fails validation. |
| `LobbyEntryInvitation.issuerId` | **Required** game-scoped issuer ID when invitation context is supplied. | A missing or malformed ID fails validation. |
| `LobbyEntryInvitation.targeted` | **Required** boolean when invitation context is supplied. True identifies a named invitation. False identifies a general invitation. | Omitting it or supplying another type fails validation. |
| `LobbyEntryDecision` and `LobbyEntryDecision.allowed` | **Required** exact result object containing a boolean. True lets the host continue checking entry. False denies entry. | A missing field, another type, or an extra field produces `INVALID_RESULT`. |
| Rust `GameServer` and its runner/router | **Required** for an untyped Rust Room. Implement `manifest`, `init`, `tick`, `on_player_join`, `on_player_leave`, and `is_game_over`. Use `run_game_server` or `create_game_router`. The `*_ext` methods retain host request context when needed. | The required trait implementation fails to compile or the host cannot complete a lifecycle step. |
| Rust `TypedGameServer` and Session Stream | **Optional** as an alternative runner when HTTP covers the game's needs. Once selected, implement `manifest`, `init_typed`, `step_typed` and `is_game_over_typed`; implement lifecycle hooks when game state or projections depend on roster changes. Use `run_typed_game_server` or `create_typed_game_router`. | The typed runner cannot execute missing required methods. A game that depends on Stream loses startup or recovery on an incompatible host. |
| Manifest, match setup, and tick/result types | **Required** for Room play. `GameManifest` supplies metadata and seat/rate limits, `MatchConfig` supplies host identity and setup, and `TickContext` and result types carry the current simulation step. Use `optionsSchema`/`options_schema` where options need a declared shape and validate the values your rules depend on. | An invalid manifest or result fails admission or dispatch. A missing game-specific option check can accept invalid configuration. |
| `joinable` and next-match policy | **Required** when the rules promise late seats, ready-up, or particular match rollover behavior. Keep assigned seats distinct from active players and handle rejoin. | New seats may be unavailable or a completed match may not reopen as intended. |
| Private player views and active roster | **Required** for hidden-information games. Configure private mode, declare the active-roster capability on a supported runner, and return exact recipient views for the active roster. Test Join, Leave, rejoin and the empty roster. Check the Rust runner limitation in its guide. | A missing or malformed view or roster fails closed. An incorrectly authored private projection can reveal another player's information. |
| Trusted commands | **Optional**. Implement `onCommand` or `on_command`/`on_command_ext` when the game uses host commands. Handle each authenticated command through the same authoritative state rules. | A game feature that relies on a command cannot run until its handler exists. |
| Semantic actions and receipts | **Required** when the game reports the outcome of an individual action. Return `actionResults`/`action_results` keyed to each submitted `actionId` and distinguish applied from rejected or unresolved. | HTTP queue acceptance or a newer tick gives no proof of execution. Blindly repeating an ambiguous action can duplicate its effect. |
| Guarded human actions and host time | **Optional** for games that can identify and validate the player's unchanged intent. Where both host and installed SDK support guarded v2, set Node manifest fields `guardedHumanActionsVersion: 2` and `guardedHumanActions`. In Rust, override `GameServer::guarded_human_actions_v2` or `TypedGameServer::guarded_human_actions_v2` with the supported action list. Keep frame-sensitive actions strict. Use the original server-time sample for wall deadlines. | A versionless list retains legacy behavior. An unsupported declaration or missing required time leaves the new path unverified. If the game cannot establish a deadline-dependent action's eligibility, reject that action by ID. |

See the [Room Host protocol](../protocol/room-host-v1.md) and
[Session Stream protocol](../protocol/session-stream-v1.md) for wire
messages and platform behavior. `/health`, `/manifest`, `/init`, `/tick`,
`/stream`, and the Agent host routes are served by the runtime or SDK for
the host; browser game code uses the browser SDK.

## Public helpers and mode-specific services

### Gameplay mode profiles

See the [gameplay mode guide](../protocol/gameplay.md) for the three profiles
and their action paths. Room membership, allocation, and Observation v2 use
their existing settings.

| Item | Level and when it applies | If omitted or invalid |
| --- | --- | --- |
| `randseed.gameplay.json` | **Optional**. Once selected, `gameplayMode` is **Required**. State-based and hybrid profiles require unique, explicitly declared action lists. Hybrid lists must be disjoint. Pure real-time allows any valid action name. | No file preserves the application's existing path. A malformed declaration fails preflight. |
| Browser `createGameplayAction(config, name, fields, actionGuard?)` | **Optional** builder for a declared profile. Valid configuration, name, and unreserved fields are **Required** when called. The guard is **Required** for state-based actions and must be absent for real-time input. | Omission leaves envelope construction to the game. Invalid options, keys, names, or guards throw `TypeError`. The helper builds data only. |
| Node `gameplayManifest(config)` and Rust `GameplayProfile::parse` / `guarded_human_actions_v2` | **Optional** manifest helpers. A valid declaration is **Required** when calling the parser or builder. Verify Guard v2 host support before advertising guarded names. Pure real-time contributes no guard fields. | Omission leaves manifest and admission behavior unchanged. Invalid configuration returns or throws `INVALID_MANIFEST`. |
| Node `matchesGameplayAction` and Rust `GameplayProfile::matches_gameplay_action` | **Optional** helpers. Pass the actual dispatched name and incoming data. An independently computed guard is **Required** for state-based actions even at the current tick. Game rules and authorization still apply before effects. | Invalid or stale action data returns false. An invalid Node configuration throws `INVALID_MANIFEST`. Omission leaves validation to the game. |
| CLI `gameplay.checkManifest(actual)` and `gameplay.checkAction(name, data, expectedGuard?)` | **Required** evidence in the selected `clock` scenario for a declared profile. Use the complete game manifest and capture each declared action, or one valid input for pure real-time. Include counted assertions bound to the game. | Missing evidence leaves verification incomplete. A mismatch fails the check. Passing covers the exercised local contract. |
| CLI `preflight` and `preflight --read-only` source evidence | **Required** for recognized JS/TS paths where a guarded Room send omits `data.action` or a bounded pending-write wait can lead directly to a trusted stale read. The checks apply without `randseed.gameplay.json`. | Inspect the reported file and line, repair the source, and rerun. A required finding exits 2 with `UNVERIFIED` if no check fails. An asserted failure exits 1. |

### Additional services

| Export family | Level and when it applies | If omitted or incompatible |
| --- | --- | --- |
| Seed helpers and RNG | **Required** when authoritative rules use randomness. Use the supplied `options.randomSeed`, seed derivation and `ChaCha20Rng`; preserve deterministic state/cursor. `Mulberry32` is available for legacy contracts. | Replaying the same inputs can produce different outcomes. |
| Replay types, validation, and storage helpers | **Required** if the game consumes or produces its own replay artifacts; **Optional** for simple gameplay that leaves storage to the host. Both SDKs export validation and storage-tier helpers. Node also exports execution and Tier B split/assembly helpers. | Recovery or replay files can diverge or become unreadable. The existence of helpers does not prove that a deployed host supports a recovery route. |
| Game Data | **Required** when the game selects Game Data to provide its promised records or progression. Other supported persistence interfaces may fit a different scope. Use `platform.data` in Node and `PlatformClient::data()` in Rust. Choose schema, get, put/delete or atomic mutate, query and aggregate according to the feature. Verify host enablement, revisions, idempotency, and readback across the boundaries the game promises. | Room memory or room-scoped storage can lose the data the game promised to retain across boundaries. |
| Room storage and messaging | **Optional**, or **Required** where a core feature depends on them. `PlatformClient` provides SQL, KV get/put/delete, broadcast, directed sends and online roster reads. Rust also exposes `get_players_with_profiles`. Keep the Room storage scope explicit. | The dependent feature loses messages, roster details or scoped persistence. |
| Result Units | **Recommended** for secondary match reports; **Required** where the result is a promised feature. Declare `resultDefinition` and emit validated `resultUnits`. | Match play can complete without optional reporting, but downstream consumers get no result events. |
| Agent contracts and views | **Optional** for assistance; **Required** for advertised Agent modes. Use capability and player-contract callbacks, recipient projection helpers and the typed lease/action/receipt contracts. | Agent features become unavailable. Incorrect projections can disclose another seat's state or admit unsupported operations. |
| Server purchases | **Optional** as a feature. Games that offer purchases are **required** to preserve server-authorized intent and handle the [trusted v1 fulfillment command](../protocol/payment-fulfillment-v1.md) atomically and idempotently. `PlatformClient.purchase` requires an enabled host. `decodePaymentFulfilledCommand` (Node) and `decode_payment_fulfilled_command` (Rust) are **optional** typed wire validators. | Ignoring fulfillment leaves orders without an applied entitlement. Applying a replay twice can change inventory again. |
| `PlatformDataClient.commitPaymentGrant`, `GameDataClient::commit_payment_grant` | **Required** for the [durable grant protocol](../protocol/payment-grant-v1.md) on a compatible Room host. A matching authorized replay returns the original receipt. | Unsupported, rejected, or uncertain writes leave the order unresolved until verified. Preserve and reconcile the original order. |
| `GameDataPaymentGrantRequest`, `.payment`, `.mutations` | **Required** when submitting a grant. Copy the immutable trusted event and supply 1–25 unique recipient-owned puts. | An invalid request fails without an authorized write. |
| `GameDataPutMutation` (Node), `GameDataPaymentGrantPut::Put` (Rust) | **Required** mutation type within a grant. Supply `op: "put"` through the declared type. | Other operations cannot earn a payment grant receipt. |
| Put `.collection`, `.id`, `.expectedRevision` / `.expected_revision`, `.value` | **Required** for each put. Use the scoped collection, recipient-owned ID, current revision, and flat declared scalar inventory fields. | A stale revision, invalid owner, or invalid value rejects the grant. |
| `GameDataPaymentGrantReceipt`, `.eventId` / `.event_id`, `.orderId` / `.order_id`, `.items` | **Required** on success. Verify the exact order and event and use the original committed items for correlation. | A missing, malformed, or mismatched receipt cannot confirm fulfillment. |
| `GameDataPaymentGrantItem.collection`, `.id`, `.revision`, `.deleted` | **Required** receipt fields. Use the committed documents and revisions for correlation. `deleted` is false. Read Game Data for the current quantity. | A missing or invalid item invalidates the receipt. |
| Validators and structured errors | **Recommended** at custom integration boundaries. Use the exported manifest, roster, tick, JSON, result, replay and Agent validators appropriate to the call. Preserve SDK machine-readable error codes and distinguish an uncertain outcome from a definitive rejection. | Schema errors surface later, diagnostics lose detail, or a caller makes an unsafe retry. |
| Diagnostics and low-level transport | **Optional**. Node `runSerialBenchmark` and Rust `run_serial_benchmark` help measure game callbacks. Use public Stream message types and helpers such as Node `attachStreamUpgradeHandler` or Rust `create_game_router_with_stream` only for a custom transport. | Benchmark and transport diagnostics are unavailable. A custom protocol path needs its own compatibility verification. |

The exact source inventory is in the [Node package exports](../node/src/index.ts)
and the [Rust crate exports](../rust/randseed-game-sdk/src/lib.rs). The
[server interface reference](../protocol/server-sdk-reference.md) links to
the relevant service contracts.

For purchases, enable the `purchases` profile and its `payments` scenario in
`randseed.quality.json`. Trusted full preflight uses the declarative
`test/randseed/payments.test.mjs` binding to exercise the real submit, retry,
cancel, and command handlers with synthetic payments. It independently inspects
the inventory projection and grant proof through the supplied local adapter
for separate payment and fulfillment, duplicate delivery, and recovery. A
legacy projection without grant evidence and unavailable bindings remain
`UNVERIFIED`. See the [offline payment evidence guide](../protocol/quality/payments.md).
Verify compatible Room deployment and durable readback independently of the CLI.
The `assets` scenario covers game statistics. Confirm the actual Room host,
deployment, and authorized player flow separately.

## Timing and safe recovery

A snapshot's tick identifies the frame a player saw. The host owns advancing
the logical simulation clock, and the server callback sees the tick it is
executing. The game owns rules and projections. A later server tick can make an input stale even when the player's view
was current at the click. Use logical elapsed time for simulation timers.
Where the host and installed SDK both support the guarded v2 contract,
Node reads `ctx.serverTimeMs` and Rust reads the optional sample through
`tick_with_server_time` or `step_typed_with_server_time`. Before using it,
confirm the installed SDK contains that API and the host emits the
negotiated field. Compare the sample to the stored deadline and expire the
old phase before checking the action's exact guard. Project the
deadline and allowed intents only to authorized recipients. Replay uses the
recorded sample. If time is absent and no trusted historical policy applies,
reject deadline-dependent operations by their original IDs. Keep the latest
authoritative state as the basis for new intent. A definitive pre-enqueue
stale conflict permits revalidation and a new user attempt. A timeout,
ambiguous conflict, or queued response still needs receipt reconciliation.
Use business idempotency for irreversible operations.

## Verification and contributions

| Deployment CLI interface | Level and when it applies | If omitted or unsupported |
| --- | --- | --- |
| Standalone `@randseed/cli` npm distribution | **Optional** after its official public release. Supplies the `randseed` executable and compiled validators for local checks. Verify npm release metadata and the installed capabilities. | Use a reviewed checkout or the local bin of the verified Git Server SDK. |
| `randseed preflight` | **Optional** local check. Build mode uses Linux with Node.js 22 or 24, Git, tar and the game's tools and runs trusted scripts from committed `HEAD`. Use the Node.js version declared by the deployment workflow for parity. | CLI 0.1.0 requires Node.js 24 for builds. Missing evidence, including an unavailable committed checkout, leaves affected checks `UNVERIFIED`. |
| Workflow profile evidence | **Required** for complete local deployment verification. The v19 profile supplies supported workflow rules, including Open Room. A recognized v18 profile can run legacy build, browser-scan and packaging checks with lower artifact limits and legacy allocation. | Legacy v18 remains `UNVERIFIED` for deployment compatibility. Missing, unsupported or conflicting workflow evidence also stays `UNVERIFIED`. A recognized header leaves template integrity and target host behavior to separate verification. |
| v19 browser runtime artifact validation | **Required** for v19 browser exports. The build preflight scans the final HTML and JavaScript for `window.top`, `top.location`, `parent.location` and `window.parent` case-insensitively, including SDK and other vendor code. Local preflight also scans `.cjs` and retains the 16 MiB scan ceiling for an individual file. | A blocked pattern fails artifact validation. Trace the affected file to its source or dependency and rebuild with compatible code. Follow the workflow check if the CLI is unavailable. |
| Open Room browser membership transport | **Required** for v19 full-stack Open Room builds, including implicit Open. Use the official browser SDK's `RoomClient`. The final root `index.html` must directly reference a built module entry and load the membership transport through an entry or `modulepreload` reference. | Missing transport evidence fails deployment. Use the [build guide](../protocol/quality/README.md) to diagnose the final browser bundle. Read-only preflight cannot establish this evidence. Verify Room admission on the target host separately. |
| Room observation source evidence | **Required** for complete local preflight when a target is declared or the scan recognizes an official `RoomClient`. A proven source conflict with a declaration fails. Matching source evidence applies to inspected constructor options. | Incomplete evidence produces `ROOM_OBSERVATION_TARGET_UNVERIFIED` and exit 2 when no check fails. Verify readiness on the actual target. |
| Direct Node Server SDK dependency source | **Required** when the game directly declares `@randseed/server-sdk`. Use the [official Git repository](../node/README.md#install-from-github) and verify the resolved lock. | Both preflight modes fail confirmed use of the retired npm registry distribution with `SERVER_SDK_NPM_DEPRECATED`, even with no quality plan. Games without a direct Node Server SDK dependency can omit it. |
| `--read-only` | **Optional** inspection flag on Node.js 20+. Select it to inspect current files and review source and dependency findings without installing game dependencies or running game scripts. | The default checks committed `HEAD` and runs selected local scenarios when applicable. |
| `--build` | **Optional** alias for the default mode for older integrations. | The same build runs without the flag. Combining it with `--read-only` is a usage error. |
| `--json` | **Optional** structured output. Reports include per-file `fixes` with confirmed errors or warnings when there is enough evidence. | The CLI prints human-readable results and suggested actions by default. Exit codes apply in either format. |
| `findings` | **Optional** additive report summary. Each entry has a code, category, priority, blocking flag, zero-based `checkIndexes` and `fixIndexes`, `repairSteps`, and `verification`. | Older CLI reports expose `checks` and `fixes` directly. Keep those arrays as evidence and use the existing exit status for automation. |
| `findings[].file`, `line`, `group`, `groups` | **Optional** location or scenario identifiers when known. The line is 1-based. | Use the linked check and fix details when the location or group is unavailable. |
| `findings[].priority` and `blocking` | **Required** in each finding. P0 includes confirmed failures and blocking code risks. P1 includes other evidence gaps and advisory code risks. P2 covers follow-up advice. Blocking applies to linked local `FAIL` or `UNVERIFIED` checks. | Use the check's status for evidence. Priority indicates what to address first. |
| `findings[].verification` | **Required** in each finding. `scenarios`, `tools`, and `acceptanceCriteria` describe planned verification. A local `command` is **Optional** when applicable to a trusted committed checkout. | Use actual check results for execution evidence. Verify Preview separately. |
| `fixes[].line` | **Optional** 1-based source location when known, used with `file`, `code`, `reason` and `action`. | Review the reported file or manifest field when location is unavailable. Advisory warnings alone do not affect exit status. |
| `checks[].group` | **Required** for `stage: "quality"` to identify the config, scenario, or capability. | Earlier report stages do not need a group. A capability label does not prove behavior. |
| `fixes[].group` | **Optional** quality group, when the correction belongs to a specific scenario or capability. | Review the code and file when the group is unavailable. |
| `checks[].file` and `line` | The file is **Required** for results from the scenario runner. Source checks may include an **Optional** file and 1-based line. | Unavailable, unselected or earlier skipped checks may use the path in suggested fixes instead. |
| `checks[].assertions` | **Required** for results from the scenario runner, with a positive count on `PASS` and `QUALITY_SCENARIO_SAMPLE_ONLY`. | A count describes the assertions that ran. A successful scenario using the supplied synthetic game adapter reports `UNVERIFIED`. |
| Room action and outcome source coverage | **Optional** bounded CLI review for supported JS/TS paths. Strong evidence for an uncovered gameplay action, unfiltered Result Unit participants, or a silent history read failure reports `UNVERIFIED` at the affected site. | Unknown dispatch and storage behavior need game-bound evidence. The absence of a warning leaves full coverage and host behavior unverified. |
| Room data recovery and scenario source evidence | **Required** where preflight identifies a linked authoritative read that cannot establish late recovery, or a selected scenario bypasses its claimed evidence. A locally linked timeout without proof of dependency reports advisory `SOURCE_ROOM_DATA_RECOVERY_REVIEW`. | Strong findings are `UNVERIFIED` even when the selected scenarios pass. Review [pointed findings and fixes](../protocol/quality/README.md#verify-late-game-data-recovery). Language constructs outside this bounded scan and target-host behavior need separate evidence. |
| Room Result Unit match roster | **Required** when an exercised local Room callback emits `resultUnits`. Each event identifies the fixture's match and includes only its assigned players. A synthetic opponent may still be represented in the match summary. | A well-formed event with a roster or match identity mismatch reports `QUALITY_ROOM_RESULT_ROSTER_MISMATCH` and fails. Unobserved terminal outcomes and actual Archive delivery need separate evidence. |
| History read-back evidence | **Recommended** when the game offers history. Verify a genuine committed record through the game's authorized read path after refresh or restart. | Games without a history feature need no history UI. A terminal receipt, Result Unit, or local save alone leaves live history unverified. |
| `QUALITY_ROOM_REVIEW` and `SOURCE_ROOM_*_REVIEW` | **Optional** advisory checks for a backend without a plan or source patterns associated with timing, settlement, or reconnect. | Review the suggested scenarios against actual game behavior. These warnings do not change the exit code and cannot establish a defect or a pass. |

| Local quality plan and callback | Level and when it applies | If omitted or unsupported |
| --- | --- | --- |
| `randseed.quality.json` | **Optional** versioned opt-in for local game evidence. | Without a plan, applicable default checks still run and local gameplay remains unverified. An invalid plan fails before game scripts. |
| `version` | **Required** for a plan. Set to `1`. | Absent or unsupported versions fail validation. |
| `targetObservationProtocol` | **Optional** top-level field for a verified target. Use numeric `2` to require an effective `observationProtocol: 2` or numeric `1` to require omission for a legacy v1 host. It can be the only field beside `version`. | Without a declaration, a recognized RoomClient whose effective option cannot be established as numeric `2` leaves preflight `UNVERIFIED`. Invalid values fail configuration. |
| `capabilities` | **Required** for a gameplay plan. Select unique applicable names or `[]`. | Absent or unknown values fail gameplay plan validation. A protocol-only plan can omit this field. Unselected capabilities provide no corresponding evidence. |
| `capabilities[]` | **Optional** per capability. `room` requests the supported staged Node loopback test and `sdk` requests lock evidence for declared npm and Rust SDKs. `persistence`, `purchases`, and `statistics` require a matching scenario. | Selected capabilities without required evidence remain `UNVERIFIED`. A confirmed SDK mismatch fails. Automatic Room checks do not start Rust servers. |
| `capabilities[]: "guardV2"` | **Optional** claim. When selected, the staged `room` manifest check and game-bound `clock` scenario are **Required** for complete evidence. | Omit the claim for legacy games. A valid staged versionless list can produce an advisory review. The check also runs without a gameplay profile. |
| `capabilities[]: "lobbyEntry"` | **Optional** local Node.js claim for exact Lobby entry on a compatible CLI. When selected, `room` and a staged HTTP decision from the initialized server are **Required** for complete local evidence. Either exact boolean result is valid. | Omission adds no check. CLI 0.2.7 rejects the capability; omit it from release configuration until hosted checks support it. On a compatible build, missing prerequisites or unreadable evidence are `UNVERIFIED`. A missing callback or proven invalid result fails. |
| `capabilities[]: "authoritativeClock"` | **Optional** claim for calendar or cooldown actions. Selecting it requires a game-bound `clock` scenario and a staged `room` probe for the default Room source, or independently verified fallback evidence. | Omission leaves existing preflight checks in place. Read-only, unsupported host, or missing evidence stays `UNVERIFIED`. The Guard v2 and gameplay claims are independent. |
| Served `guardedHumanActionsVersion` and `guardedHumanActions` | **Required** when claiming `guardV2`. The CLI reads the staged server's `GET /manifest` and checks numeric version `2` and 1–64 unique, valid action names. | An observed mismatch fails. Read-only mode, a missing `room` selection, or an unavailable probe leaves the manifest evidence `UNVERIFIED`. |
| Node runtime for the `room` capability | **Required** for the selected automatic Node.js Room probe. Match `backend.runtime`; bare `node` and `nodejs` select 22, and explicit aliases select 22 or 24. The CLI uses its current interpreter when matching or a trusted system candidate in `/usr/bin` or `/usr/local/bin`. | No matching runtime leaves the probe `UNVERIFIED`. Supply the runtime locally and rerun with the required Node.js major. Assess target Room behavior separately. |
| SDK lock evidence | **Required** when selecting `sdk`. For Node and browser SDKs, verify the matching declaration and resolution in the selected npm lock. For the Rust SDK, verify the supported Cargo declaration and official locked Git revision. | Unsupported or incomplete Cargo inputs stay `UNVERIFIED`. Review them manually with Cargo's locked build checks. Without the capability, diagnostics remain advisory. |
| `scenarios` | **Required** nonempty list of unique supported IDs for a gameplay plan. | Invalid selections fail validation. A protocol-only plan runs no scenarios. A missing selected test leaves its group `UNVERIFIED`. |
| `room` | **Optional** fixture configuration when `room` is selected. Use synthetic data. | Use the default fixture when absent. Supplying it without the capability fails validation. |
| `room.players` | **Optional** unique synthetic seat IDs within the guide's limits. | Defaults to `seat-a` and `seat-b`. Invalid values fail validation. |
| `room.options` | **Optional** synthetic JSON object. | Defaults to `{}`. Other value types fail validation. |
| `test/randseed/<id>.test.mjs` default export | **Required** function for each selected scenario. Await local work from the callback. | Missing, unloadable, changed, timed-out, or skipped evidence leaves the scenario `UNVERIFIED`. A thrown callback fails. |
| Callback context `assert.ok`, `assert.equal`, `assert.deepEqual` | **Required** to collect scenario evidence. Use at least one counted strict assertion from the context. | A scenario without a counted assertion cannot pass. A failed assertion fails even when caught. |
| Callback context `capabilities` | **Optional** to consume. The runner supplies the plan's declared names. | Tests that do not use it still need to exercise the actual game behavior. |
| Callback context `authoritativeClock.checkAction(policy, driver)` | **Required** once in an opted-in, counted `clock` scenario. Await it and run the supplied steps against actual game code and synthetic inputs. | An absent, incomplete, or unawaited call stays `UNVERIFIED`. Contradictory observations or repeated calls fail. |
| `policy.action`, `policy.mode`, `policy.firstAtMs`, `policy.countdown` | **Required** for the clock check. Identify one representative protocol action, choose `calendar` or `cooldown`, give the first applied epoch time in milliseconds, and declare whether there is a countdown. | Omitted evidence stays incomplete. Unsupported values fail. |
| `policy.boundaryMs` and `policy.nextBoundaryMs` | **Required** for `calendar`. Supply increasing epoch times for the business calendar's next two reset boundaries. | These fields are absent for `cooldown`. Missing or contradictory calendar evidence stays incomplete or fails, respectively. |
| `policy.cooldownMs` | **Required** positive safe integer for `cooldown`. The CLI derives both eligibility boundaries from the prior successful grant. | This field is absent for `calendar`. Missing or invalid duration evidence stays incomplete or fails, respectively. |
| `policy.fallback` | **Optional**. Use `input` or `host` only if the source stays authoritative and replayable on the target. `ctx.serverTimeMs` takes precedence when supplied. | Omission requires Room time. Confirm the current RandSeed Room manifest advertises Guard v2 support in the staged probe. |
| `policy.hostVerified` and `policy.replayable` | **Required** values of `true` when declaring a fallback. Verify the installed host's timestamp provenance and deterministic replay, and exercise an isolated replay in the scenario. | An unverified declaration leaves evidence incomplete. Contradictory values fail. |
| Clock `driver(step)` | **Required** async driver for the check. Act on the supplied `kind`, `action`, and `actionId`. Bind present `serverTimeMs`, `inputTimestamp`, and `hostTimeMs` to the applicable sources. Exercise the supplied `clientTimeMs`, `clientDay`, and `clientTimeZone` only as untrusted test inputs. | Missing time fields represent absent samples. A missing observation remains incomplete. Use the [step contract](../protocol/quality/README.md#verify-authoritative-clocks). |
| Clock observation `action`, `receipt.actionId`, `receipt.status`, `usedTimeMs`, `nextEligibleAtMs`, `before`, `after` | **Required** for each step. Capture the actual input, authoritative time and state, and matching terminal receipt. Use `null` for both times when all trusted samples are missing. | Missing fields leave evidence incomplete. A mismatched time, receipt, effect, or boundary fails. |
| Clock observation `countdownMs`, `restored`, `replayed` | **Required** when applicable. Capture the countdown for timed observations if enabled. Confirm persistence on `restored` and isolated replay on a fallback's `replay` step. | Missing applicable observations stay incomplete. Wrong countdown, persistence, or replay evidence fails. |
| Callback context `guardV2.checkCase(kind, evidence)` | **Required** inside a passing, counted `clock` scenario when `guardV2` is declared. Submit the [case matrix](../protocol/quality/README.md#verify-guard-v2-in-clock) for one representative state-based action from the served list. | The runner supplies the callback only for the selected Guard v2 clock. Missing cases leave evidence `UNVERIFIED`. Conflicts fail even if the scenario ignores the return value. |
| `evidence.data.action`, `evidence.data.actionGuard`, `evidence.originalGuard` | **Required** for each case. Capture the same named action throughout and preserve its original intent guard through delivery. | Omitted observations leave evidence incomplete. A changed submitted guard fails. |
| `evidence.actionId`, `evidence.receipt.actionId`, `evidence.receipt.status` | **Required** for each case. Capture the sent ID and its terminal receipt from the game. Only a duplicate reuses an ID from the matrix. | Missing receipts leave evidence incomplete. A different ID or unexpected terminal outcome fails. |
| `evidence.before`, `evidence.after` | **Required** for each case. Use independent, nonempty JSON object snapshots of the selected authoritative business effects. For a timed rejection, compare against a control that advances time without delivering the input. | Missing projections leave evidence incomplete. Applied delayed actions change the projection unless `policy.idempotent` is true. Rejections and duplicates must add no effect. |
| `evidence.delayMs`, `evidence.currentGuard`, `evidence.deadlineMs`, `evidence.processedAtMs` | **Required** for their respective cases. Supply each required controlled delay for `delayed`, the changed guard for `stale`, and the equal deadline and processing time when `expired` applies. | Missing cases or observations leave evidence incomplete. Inconsistent observations fail. |
| `evidence.policy` | **Optional** declaration by the game. Use the same effective policy across cases for the representative action. | Omission uses the default matrix. Unknown policy fields, invalid values, or inconsistent policies fail. |
| `evidence.policy.validForMs` | **Optional** positive safe integer for remaining validity at intent capture. A delay shorter than this must apply. A delay at or beyond it must reject. Include immediate delivery at `0` ms when the window is at most `100` ms. | Omission expects all four standard delays to apply and a separate expiry case. Explicit `null` keeps the four delays applicable and makes the expiry case inapplicable. Submitting an expiry case with `null` fails. |
| `evidence.policy.idempotent` | **Optional** boolean. Set to `true` to permit an applied delayed action with unchanged business effects. Matching receipts and no effects from rejections or duplicates are still **Required**. | Omission defaults to `false`, which requires a change in projected business effects when the action applies. |
| Callback context `skip()` | **Optional** to call when a scenario cannot run. | Calling it leaves required evidence `UNVERIFIED`. An ordinary return still needs counted assertions to pass. |
| Supplied quality sample and `kit.mjs` | **Optional** examples and test doubles. With selected scenarios, bind counted assertions to the actual game and substitute local fixtures for external dependencies. | Using the sample adapter leaves successful assertions `UNVERIFIED` with `QUALITY_SCENARIO_SAMPLE_ONLY`. Kit helpers are compatible with actual game tests. Assertion failures still fail. |
| `verifyWalletRecovery(context, driver)` | **Optional** cold-start helper for a wallet that needs a fresh authoritative balance after recovery. Use a selected scenario and the runner's counted assertions. | Supply equivalent game-bound evidence when the wallet is required. Local results leave the target host unverified. |
| Wallet recovery `driver.run(step)`, `driver.observe()` | **Required** when using the helper. Bind the declared steps and measured effects to actual game code with synthetic storage and request identities. | Missing or failed assertions cannot establish recovery. See the [wallet driver contract](../protocol/quality/README.md#verify-wallet-recovery-against-game-code). |
| `verifyDataDependencyRecovery(context, createDriver)` | **Optional** for a data-dependent action. The helper uses counted `context.assert`, three fresh drivers, and one in-flight read per scope and key in its fixture. | Use equivalent fault and recovery assertions for another retry policy. Local success leaves target-host behavior unverified. |
| Data recovery `createDriver()`, `driver.run(step)`, `driver.observe()` | **Required** when using the helper. The factory returns a fresh driver. Use the declared step and observation fields with the actual game, its client, a local transport, and a controlled clock. | Incomplete observations or failed assertions fail the fixture. See the [step and observation contract](../protocol/quality/README.md#verify-late-game-data-recovery). |
| Data recovery `step.scope`, `minRevision`, `revision`, `delayMs`, `ms`, `id`, `status` | **Required** for their applicable steps in the driver contract. A receipt may omit `id` to exercise unavailable identity evidence. | A missing receipt ID leaves a dispatched action unconfirmed. A new explicit intent can use an ID generated by the real client. |
| Data recovery `scope`, `verified`, `revision`, `guardReady`, `maxReadFlights` | **Required** observations of current scope, authoritative data, the dependent Guard, and peak request concurrency for the same scope and key. | Report `null` for a revision that has yet to be verified. Derive the peak from actual local transport requests. |
| Data recovery `dispatchedIds`, `pendingId`, `effects`, `unrelatedEffects` | **Required** observations of outgoing action IDs, current pending ID, and applied dependent and unrelated effects. | Report `null` if no intent is pending. Missing or unrelated receipts leave confirmation pending. Observe a matching rejection with zero additional effects. |

From a game with the Git Server SDK installed, run
`./node_modules/.bin/randseed preflight --help`. Games without a Node server
can use the standalone CLI or a separate reviewed SDK checkout. See the
[CLI and exit codes](../README.md#deployment-preflight) and the
[quality plan and scenario guide](../protocol/quality/README.md).
The plan and callback are CLI contracts. They do not add an SDK runtime API.

A `package-lock.json` that reflects `package.json` is **Required** when v19
selects `npm ci`. An out-of-sync lockfile stops the install. The preflight can
report npm's missing or invalid entries and provide lockfile repair steps.
Verify the repaired lock with `npm ci` using CI's Node.js and npm versions.

1. Verify the pinned lockfile, installed declarations, and actual browser
   bundle or executable. For a game server running locally, follow
   [Room preflight](../protocol/room-preflight.md). Use
   `./node_modules/.bin/randseed-room doctor`, `validate`, and `integration`
   against a disposable local server with a synthetic Game ID and data.
   A reviewed SDK checkout can run the same subcommands using
   `node node/bin/room-check.mjs`.
2. From this SDK checkout with Node dependencies present, run `npm test`
   and `npm run sdk:preflight`. For Rust, run `cargo fmt --all --check`
   and `cargo test --workspace --locked`.
3. Verify the deployed artifact and host pair in an authorized Preview.
   Exercise first snapshot, required gameplay, receipt and rejection paths,
   and relevant reconnects or private projections. For promised persistence,
   read the same record after restart and a new release. Record the commands,
   version evidence and the consequence of any `UNVERIFIED` check.

Every public SDK addition or contract change must update this inventory
before acceptance. Compare the documented name and signature with the
exported implementation or declarations. Specify the level and its trigger,
what fails or is lost when omitted, supported languages and host/version
requirements, and an applicable verification command or explicit
`UNVERIFIED` status. Update the root [README](../README.md) and its copyable
prompt in the same PR, plus affected language entry points. Apply the
[required SDK interface review skill](../.github/skills/sdk-interface-review/SKILL.md)
before acceptance. Keep deployment, publication, and game evidence separate.
