<a id="randseed-sdk-integration-and-sandbox-self-check-prompt"></a>

# RandSeed SDK integration and Sandbox acceptance

<a id="prompt"></a>

> Inspect this game's source, lockfiles, and build. Follow the RandSeed Game
> Integration skill for its resolved SDKs. Use Node.js/TypeScript or Rust for a
> new game server. Go, .NET/C#, and C++ are **To be supported**. Implement the
> requested integration changes within the authorized game repository. For a
> Node Server SDK install or intentional update, discover a candidate from
> the official RandSeedOrg/RandseedSDK Git root without executing it.
> Review the exact commit before npm installation. Install only that full
> reviewed SHA and verify the lockfile records the same full commit SHA. If the
> Node Server SDK lacks a required capability, review the replacement before
> installing it, rebuild, and verify installed and packaged server support.
> Use the reviewed lock for verification. For Rust, verify Cargo.lock and
> use a locked Cargo build.
> If you cannot access linked docs, the game repository or artifacts, a shell,
> or the target host, continue with available evidence. Mark only affected
> checks `UNVERIFIED`, identify what is missing, and give the next step. Require
> evidence for reviewed revisions, results, and host support. Run the shared SDK
> adoption scan below when available. Report its code evidence separately from
> what this game needs and what you verify on the target host. For a new private Room,
> use the matching authoritative template and opt in to the active roster.
> Prefer Open Room for new full-stack games. Preserve the requested policy.
> Verify required capacity overflow on the target release and the official
> RoomClient membership transport in the final Open Room browser build.
> Choose authorized automatic entry for a shared lobby or player-initiated
> entry for separate tables. Verify the target's browser Observation protocol,
> put observationProtocol: 2 on RoomClient where required, and rebuild.
> Warm does not join. Gate actions on connected status and a fresh authorized
> snapshot. Use only the current roster and disconnect and clear state on exit.
> When showing Room players, prefer the roster's public displayName and
> avatarUrl. Match self by the active RoomClient allocation's playerId,
> use fallbacks when unavailable, and clear stale details on session changes.
> There is no pre-Room profile API.
> For a Room game, run `randseed-room doctor`, `validate`, and `integration` on your own
> disposable local artifact. Check startup, reconnect, critical actions, and
> private delivery in authorized Preview. Identify data that must survive
> restarts and releases, even if the game has no storage calls yet. For
> `platform.data`, confirm the target host has `GAME_DATA_STORE_ENABLED=true`
> and verify cross-release readback. Assess whether the game needs Guard v2.
> If it applies, verify four layers separately. The browser passes the original
> `data.actionGuard` through the existing `RoomClient.sendAction` payload. The
> Server SDK supports the opt-in manifest and forwards `serverTimeMs` from the
> deployed Play Worker, which owns older-tick admission and clock sampling.
> The game server validates the original guard against authoritative state.
> Enable Guard v2 only with a verified compatible deployed Worker and installed
> Server SDK. For a browser SDK that uses the document channel, verify its
> publication and target Play Worker and Player Shell support before upgrading.
> Use npm view @randseed/game-sdk dist-tags --json to discover the published
> candidate. Run npm install --save-exact @randseed/game-sdk@latest
> only after verifying latest with the target host. Keep the verified
> compatible version if latest is unsuitable and record the resolved lock.
> Check the platform-provided Game ID. For hosted games, let the SDK resolve
> the authenticated Shell origin. Omit `RuntimeClientOptions.hostOrigin` and
> use `new AgentGameBridge(gameId, undefined, adapter)` if Agent is enabled.
> Do not infer the Shell origin or read private host metadata. Starting with
> `@randseed/game-sdk` 0.19.0, the constructors reject non-`undefined` origin values.
> Keep Room and Archive `baseUrl` at the default `./` to preserve the current
> Play deployment path.
> Remove direct parent-window access and verify `RuntimeClient.connect()` in
> authorized Preview. Before enabling an opted-in Shell feature, verify that
> the host advertises any
> required capability. Read the list with RuntimeClient.getCapabilities().
> Keep dependent controls unavailable if the capability is missing or
> unverified, or if a request returns CAPABILITY_UNAVAILABLE.
> Treat HOST_UNAVAILABLE as a live connection failure.
> Commit the changes when authorized. Run
> ./node_modules/.bin/randseed preflight on trusted committed HEAD when
> the Git Server SDK is installed. For other projects, use a reviewed
> checkout or a separate temporary Git SDK installation. After an official
> public release, verify availability before using
> npx --yes @randseed/cli@latest preflight. If the environment cannot run full
> preflight, continue authorized work where possible. Report it as UNVERIFIED,
> name the blocker, and give the next step to run it on the committed game in
> a trusted environment. If local gameplay checks are selected in
> randseed.quality.json, bind scenarios to actual game behavior with counted
> assertions and synthetic data. Design these tests alongside new game
> code. Select only applicable scenarios and use local doubles at external
> service boundaries. Apply the report's fix suggestions, commit, and rerun
> the same check. Exercise a deliberate defect with the same test to verify
> that it fails before you rely on a passing result. Mark skipped,
> assertion-free, and sample-only scenarios UNVERIFIED. Verify the target
> host separately. Use docs from the reviewed SDK commit that supplies
> the preflight command. For unreleased quality checks, use a trusted
> checkout of the reviewed candidate and record its commit.
> Report preflight scope, revision, and exit status when known. Use --json
> for structured evidence. Group findings by category, preserve priority and
> blocking status, and count each finding once. Use the linked checks and
> fixes as evidence. Include file and line when known, repair steps, and
> verification scenarios, tools, and acceptance criteria. If findings are
> unavailable, summarize checks and fixes directly. Verify target Preview
> separately and mark missing evidence UNVERIFIED.
> Report the release workflow's browser artifact scan on production output
> separately from the build and local Room checks. Classify the interfaces as
> required, recommended, or optional
> and describe the impact of each gap. Report PASS,
> FAIL, UNVERIFIED, or N/A with redacted evidence and artifact identity.
> Block acceptance when an applicable required check fails or lacks evidence.
> Reconcile uncertain actions before retrying.

Open the [integration skill](./game-integration/SKILL.md),
[game quality preflight](./quality/README.md), and
[Room preflight](./room-preflight.md) for the exact steps.

For timed or stateful games, run the applicable quality scenarios. Simulate
clock sample loss and recovery, final settlement failure and restart with no
further tick, both connection and snapshot arrival orders, and sparse archive
entries overlapping live results.
Select Guard v2 checks when the game and target support that opt-in.
Keep source warnings, scenario results, and target-host evidence distinct.

Use this guidance to integrate the current game with the applicable RandSeed
SDKs and verify the version deployed to Sandbox. Inspect the game repository
to identify its languages, frameworks, SDKs, build configuration, and
deployment mode. Do not assume a server language
or infer deployed behavior from source code, old examples, another game, or a
page that merely looks playable.

You may inspect and change the game repository when asked to integrate it. This
prompt does not authorize changes to RandSeed platform services, creation of
diagnostic endpoints, publishing SDK packages, deployment, or testing against
Public games or real-money flows.

## SDK adoption scan

Run with Node.js 20+ from the game root. Use the installed Server SDK at a
reviewed Git revision, or a separate reviewed RandseedSDK checkout for any
game language or delivery mode.

```sh
node node_modules/@randseed/server-sdk/protocol/sdk-adoption.mjs --build-dir dist
node /path/to/reviewed-sdk/protocol/sdk-adoption.mjs --build-dir dist
```

Choose one command. Point `--build-dir` at the game's browser build directory,
or omit it when there is no local artifact to inspect. The tool reads files
without executing the game or its workflow. If an older SDK lacks the tool,
use a separate reviewed checkout that includes it. If neither is available,
record the shared scan as `UNVERIFIED` and continue the authorized integration.

The 13 `items` reuse the code from Gamecreator's `sdk_adoption_report` step
in `docs/templates/randseed-deploy.yml` v18. Record `workflowVersion` and
`sourceSha256` with the local evidence and check which workflow ran for the
reviewed build before comparing reports. Gamecreator verifies the Agent SDK
marker in the uploaded browser artifact and sets its own `browser.agent_sdk`
mark. Adoption marks are non-blocking evidence. Approval and release
acceptance follow their existing checks.

| Scan mark | Meaning |
| --- | --- |
| `detected` | The scanner matched a pattern in an inspected file. |
| `not_detected` | The scanner inspected input and found no matching pattern. |
| `not_verifiable` | The scanner lacked usable input or could not complete the relevant inspection. |
| `not_applicable` | The scanner skipped an item for the detected delivery mode. |

The local `gameData` field looks for direct `platform.data` use in Node.js and
Rust source. Comments can match and wrappers can hide calls. Its
`applicability` and `host` fields remain `UNVERIFIED` in the scan. Browser
cloud saves and room-local storage have separate contracts. Assess retention from
game rules and user flows, including games with no detected storage calls.
Treat the durability check as required when the game uses `platform.data` or
promises retention across restarts or releases. Use `UNVERIFIED` when the need
or target evidence is unknown and `N/A` only when the capability is confirmed
inapplicable. Follow the [required persistence check](./game-data-integration.md#required-persistence-check)
for live host configuration and readback evidence. The local hint stays
outside the existing review report.

When maintaining RandseedSDK, regenerate via
`node scripts/sync-sdk-adoption.mjs --write /path/to/reviewed/Gamecreator/docs/templates/randseed-deploy.yml`.
Use the reviewed Gamecreator template, then run the same command with
`--check` and verify both scanners against the same fixtures before release.

## Interface priorities

Classify each interface by what the game needs it to do. A capability can
have different priorities in different games.

| Priority | When it applies | Impact when missing or broken |
| --- | --- | --- |
| `required` | The game relies on it for launch, a core operation, or data it promises to retain. | A Room game without a working `RoomClient` connection and Room Host lifecycle can fail to launch or accept actions. A game that depends on `platform.data` can fail to load or save progression, and a memory fallback can lose it on restart or release. |
| `recommended` | The core game remains playable and a secondary feature or its data has value. | Without Result Units used only for post-match reporting, the game can still complete matches, but the reporting pipeline receives no result events from that integration. |
| `optional` | An enhancement adds value and baseline gameplay and promised data remain intact without it. | The Sandbox Room diagnostics panel can help an owner investigate connection timing. Its absence leaves the game playable. |

Use `PASS` for verified behavior, `FAIL` for a confirmed gap or broken
behavior, `UNVERIFIED` for insufficient evidence, and `N/A` for an
inapplicable check. Explain each `N/A`. An applicable `required` check
with `FAIL` or `UNVERIFIED` blocks acceptance. Record what fails, what data
or functionality is missing, or what value the enhancement adds, along with
evidence and an action for each gap.

For a game that needs cross-release data, follow the required persistence
check in the [game data integration guide](./game-data-integration.md#required-persistence-check).

### 1. Establish scope and deployment provenance

- Record the game source commit and inspect the actual lockfile(s), manifests,
  build scripts, and imports to identify the browser Game SDK and any server
  SDK. Record the browser npm package's lockfile-resolved version. For the
  Node Server SDK, record the public RandseedSDK root Git URL and resolved
  full commit SHA from the game lockfile. Verify the installed API exports,
  declarations, and CLI path. The documentation revision, a moving branch,
  a package version such as `0.0.0-git`, or a Gamecreator workspace cannot
  stand in for this evidence. For Rust and existing integrations in other
  languages, record the resolved package version or Git revision as applicable.
- If a Node game uses the registry package, has an incompatible lockfile, or
  lacks a required SDK capability, follow the
  [Git migration steps](../node/README.md#install-from-github).
  Review the exact official Git commit before installing or intentionally
  updating the dependency. Install that full SHA and verify the lockfile
  matches. Run `npm ci` with the reviewed lock, rebuild the server bundle,
  and verify installed and packaged server support. Run all three local Room
  preflight commands even if target-host evidence is unavailable. Report
  verified mismatches as `FAIL` and missing evidence as `UNVERIFIED`.
- Check the Rust SDK declaration and lock evidence when using Rust. Validate
  the build with `cargo build --locked` and verify the staged executable.
  Run the local Room checks against a separately started disposable server.
- Record the relevant Server SDK identity and Room Host protocol version,
  backend runtime, server manifest, Sandbox deployment ID, workflow run, and
  available frontend/backend artifact hashes. Verify these against the
  platform's authoritative deployment record and the resources actually
  loaded by the browser. Keep local source, built artifact, and deployed artifact distinct.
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
- Identify which player or game data is expected to survive a container restart
  or runtime release. Check the persistence path even if the source has no
  `platform.data` calls. Record why the check is `N/A` for a game with no
  such requirement or use of `platform.data`.

<a id="2-audit-the-browser-game-sdk-when-applicable"></a>

### 2. Verify the browser Game SDK (when applicable)

Follow the [managed Shell origin example](./game-integration/SKILL.md#use-the-managed-shell-origin).
In hosted game code, omit `RuntimeClientOptions.hostOrigin` and pass
`undefined` as the second argument to `AgentGameBridge`. Let the SDK resolve
the Shell origin. When upgrading to `@randseed/game-sdk` 0.19.0, remove every
non-`undefined` override before building. Keep Room and Archive on the
current Play game deployment using the default `./` unless an explicit
same-origin game base is needed.
Verify these browser paths in the authorized Sandbox or Preview deployment.
For single-player Agent controls, test in signed-in authorized Preview and
verify Agent registration, observation and action independently of the Runtime
handshake and its advertised capabilities.

- **Static games:** Do not require an SDK when the game does not use RandSeed
  Shell capabilities. Verify only the capabilities the game actually uses.
- **`RuntimeClient`:** Distinguish the host capability handshake from gameplay
  readiness. `connect()` alone does not prove that the game is interactive.
  If the game opts into game readiness, verify that `markReady()` is sent only
  after the first playable screen can accept input. After connecting to the
  target host, verify each capability required by an opted-in Shell feature
  before enabling its controls. Use `getCapabilities()` to read the host's
  list, including storage capabilities in Sandbox. Keep dependent controls
  unavailable if the capability is missing or unverified, and verify the game
  handles `CAPABILITY_UNAVAILABLE` if a request is refused. A missing document
  channel or handshake timeout leaves features unavailable. Preserve `HOST_UNAVAILABLE`
  and offer a retry where appropriate. Keep mocks in explicit local preview.
  Call `disconnect()` when tearing down the integration.
- **`RoomClient`:** Verify that the client receives and validates the first
  authoritative snapshot and that the same SDK snapshot stream drives both
  rendering and actions. Identify any parallel `/state` fetch or other path
  that updates the UI without updating the snapshot used by SDK actions.
  Verify ordinary Room startup independently of `RuntimeClient`. When using
  Shell-assisted renewal, verify a connected Runtime client for the same game
  and the `room.refreshSession` capability on the target host.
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
  capabilities match implementation. Start and stop the bridge independently
  of `RuntimeClient` and exercise Agent messaging on a compatible host. Check
  that observations contain only
  public state and the current player's own private state; do not expose other
  players' private data.
- **Deployment artifact:** Run the release workflow's **Validate browser
  runtime artifact** step on production HTML and JavaScript, including
  bundled dependencies and lazy chunks. Use the [browser upgrade guide](../README.md#upgrade-the-browser-sdk-for-the-player-shell)
  to trace a blocked shell escape report to game source or a dependency. Rebuild
  and rescan after fixing it. Record the game commit, exact installed browser
  SDK, workflow version and artifact check separately from local Room and
  authorized Preview results.
- Follow the [allocation and browser build guide](./quality/README.md#choose-a-room-allocation-policy)
  for v19 full-stack Open Room builds.
- Verify the actual browser package and [Room connection lifecycle](./quality/README.md#design-room-entry-and-readiness)
  separately from transport packaging. Mark negotiation unverified without target evidence.
- For applicable profile UI, follow the [public Room profile guide](./quality/README.md#display-public-room-profiles).
  Verify guests where supported, omitted fields, access denial and stale
  updates in authorized Preview. Keep real profile data out of test reports.

<a id="3-audit-the-server-sdk-and-room-contract-only-when-applicable"></a>

### 3. Verify the server SDK and Room contract (only when applicable)

- Verify the SDK language and runtime discovered in the game repository. Check
  the matching SDK guide or language reference, protocol, types, manifest,
  and build artifact against the actual integration.
- For a new private Room on a compatible host, use the
  [Node template](../node/README.md#run-the-authoritative-private-room-template)
  with `playerViewMode: "private"` and `activeRosterVersion: 1`, or the
  [Rust template](../rust/randseed-game-sdk/README.md#run-the-authoritative-private-room-template)
  with `player_view_mode: Some(PlayerViewMode::Private)`,
  `GameServer::active_roster_v1` returning `true`, and `run_game_server`.
  Omitting the capability selects legacy host behavior and fails private CLI
  readiness. Projection schema v1 is independent of the opt-in.
- Run the [Room preflight](./room-preflight.md) on the game's own disposable
  local entrypoint with a shared `RANDSEED_GAME_ID` and `PORT` across terminals.
  Use synthetic players and options. Record the failed stage and safe reason
  if the CLI rejects identity, the manifest, or a lifecycle response. Local
  results leave the target host `UNVERIFIED`.
- In authorized target Preview, confirm capability support, post-event
  rosters on Join and Leave, an assigned-seat rejoin, the final empty roster,
  and per-recipient delivery. If the game uses Stream, verify hydration and
  recovery too. An incompatible host blocks release. An omitted required
  roster yields `400 WRONG_ROSTER`. Use the actual callback and roster evidence
  to attribute the cause before changing the game or the host.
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
- **Game-owned data:** When the game relies on `platform.data`, confirm
  the target host has `GAME_DATA_STORE_ENABLED=true`. Check the game's
  actual durable path and how startup and storage-dependent operations behave
  when storage is unavailable. Follow the
  [required persistence check](./game-data-integration.md#required-persistence-check).
- **Actions, conflict, and retry:** List each critical action and its expected
  terminal evidence. Distinguish a confirmed rejection, ordinary conflict,
  uncertain network outcome, queued request, and business rejection. Never
  treat a tick advance, HTTP `202`, generic `409`, or timeout as proof that a
  non-idempotent action did not execute.
- **Gameplay mode.** For a game that selects a profile, read
  `randseed.gameplay.json` and the [gameplay mode guide](./gameplay.md).
  Verify its action lists, the served manifest, and captured browser inputs
  in a game-bound `clock` scenario. Compare the actual reducer action name
  and independently expected guard before effects. Record local preflight and
  authorized target-host evidence separately.
- **Guarded actions.** For any guarded integration, record the manifest
  declaration and use the corresponding deployed contract. An unversioned
  `guardedHumanActions` list retains the legacy one-tick policy. Determine
  whether the game needs Guard v2 for older-tick submissions with unchanged
  intent or authoritative wall deadlines. Keep frame-sensitive actions strict.
  Report `N/A` with a reason when Guard v2 is
  inapplicable. For an applicable check, use `FAIL` for known incompatibility
  and `UNVERIFIED` for missing evidence. Verify and record these layers separately:
  - **Browser.** Check that the game passes the exact `data.action` name and
    original `data.actionGuard` from the player's view through `RoomClient.sendAction`.
    Check the guard's 1–128 byte ASCII format and allowed characters `A–Z`,
    `a–z`, `0–9`, `._:-`. Room Observation v2 (`observationProtocol: 2`) is a
    separate opt-in.
  - **Server SDK.** Check the resolved server artifact for Node manifest fields
    `guardedHumanActionsVersion: 2` and `guardedHumanActions` or the Rust
    `guarded_human_actions_v2` method on `GameServer` or `TypedGameServer`.
    Verify delivery of the trusted `serverTimeMs` in the game's live and replay
    paths with the applicable SDK callbacks.
  - **Play Worker.** Verify eligible older-tick admission and the authoritative
    time sample on the target. Record the Worker revision from the deployment
    and any authorized Preview evidence. Keep Guard v2 disabled on the target
    pending verified deployed Worker and installed Server SDK compatibility.
  - **Game server.** Issue guards from the player's authoritative view. Verify
    that the game checks the original guard and applicable seat, turn, and
    phase atomically against current state before mutation. Test that invalid
    or obsolete guards have no side effects. Keep wall deadlines in game state
    and project them only to the intended recipient. Expire the phase using
    the host sample before checking the guard, and reuse the original sample
    on replay. Reject deadline-dependent actions by ID if the trusted sample
    is absent without a verified historical policy. Use only trusted host
    samples for wall-clock expiry. Reconcile uncertain outcomes using the
    original action's authoritative receipt before a new user attempt.
- Do not expose container lifecycle endpoints or internal streams to the
  browser. Do not add a diagnostic endpoint, polling loop, Worker binding, or
  platform behavior as part of this integration. Use only existing, documented,
  and authorized interfaces.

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

#### Sandbox Room diagnostics

Use the existing Player Shell panel when investigating an authorized Sandbox
Room; do not add a diagnostic endpoint or a separate Room connection. The
authenticated game owner must open that game's Sandbox. Preview and Public
games do not provide this panel; an Admin role alone does not grant owner
access. Availability depends on the deployed Player Shell, room host, and
browser SDK in the actual game bundle. Check the documentation and types
shipped with the resolved
[`@randseed/game-sdk` package](https://www.npmjs.com/package/@randseed/game-sdk)
for browser support and verify panel availability in the target Sandbox.

1. In the Sandbox game, open **Room diagnostics** in the Player Shell. Opening
   the panel opts into this session; it does not create another Room connection.
   If the launcher is unavailable, verify ownership, Sandbox scope, and deployed
   support. Do not infer the cause without evidence.
2. Observe **Diagnostics**, **Connection**, **Last Error**, and **Recent
   timings**. When the existing Room is connected, opening the panel starts one
   RTT probe; use **Measure RTT again** for another. Exercise the normal game
   action only when the test is authorized and safe. The panel observes one
   RoomClient at a time and does not backfill earlier activity.
3. If available, use **Copy sanitized JSON** to collect the bounded,
   session-local observations. Record the Sandbox deployment and SDK versions,
   time, and scenario alongside the evidence; do not add tokens, player data,
   payloads, or private state. Closing the panel clears its displayed session.

**Diagnostics not confirmed**, a discovery timeout, or **Not observed** does
not prove that the SDK is unsupported or identify a root cause. Close and
reopen the panel to retry timed-out discovery; if a connection or evidence is
still unavailable, report `UNVERIFIED`. An empty **Last Error** does not prove
that no error occurred. RTT is browser-to-Room round-trip time, not action
execution or commit latency. Action/Input counts and locally matched receipts
do not prove a specific action executed; HTTP `202` remains queued. Use the
normal authoritative action evidence described above.

### 5. Produce the acceptance report

- Record implementation evidence from the shared scan, why each interface is
  applicable to this game, and what was verified on the target host.
- For each interface, report its priority and the concrete game impact if it
  is missing. Use `PASS`, `FAIL`, `UNVERIFIED`, or `N/A` for the outcome,
  with source location, command or browser evidence, timestamp, and deployment
  or artifact identity. Include remediation for applicable gaps.
- State whether acceptance is blocked. For example, if an inventory read
  receives HTTP 503 `GAME_DATA_DISABLED` from the target host, report
  inventory storage as `required` with outcome `FAIL`. Players cannot load
  or save durable inventory. Have the deployment owner enable
  `GAME_DATA_STORE_ENABLED=true`, then verify cross-release readback before
  accepting the release.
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
