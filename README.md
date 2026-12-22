# RandSeed SDKs

<a id="supported-server-languages--fixed-runtimes"></a>

Build browser games with JavaScript or TypeScript. For real-time online play,
use a Node.js server in JavaScript or TypeScript, or a Rust server. Go, .NET/C#,
and C++ have reference implementations.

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

Use only the capabilities this game needs.
- Browser. Pin a verified, host-compatible @randseed/game-sdk release. Check the
  Play Worker and Player Shell for document-channel support. Await
  RuntimeClient.connect() and verify capabilities before enabling controls.
  Handle refusal or unavailability. Never access parent or top windows.
  Use mocks only in explicit local preview.
- Node. Before npm installs or updates @randseed/server-sdk, review the official
  Git commit, scripts, lockfile, and dependencies without executing them. Install
  the reviewed full SHA and verify the lock.
- Rust. Verify the official SDK source and revision in Cargo.lock, then run
  cargo build --locked.
- Room. Wait for an authoritative snapshot after joining or reconnecting. Discard
  old connection events, verify action receipts, and keep private views seat-scoped.
  Use serverTimeMs, expire timeouts before validation, and enable Guard v2 only
  when needed and supported by the SDK and host. Use verified storage for durable data.

In Implement mode, verify the official CLI package and run from the trusted game
root on Linux with Node.js 24 and no production credentials.
npx --yes @randseed/cli@latest preflight
Preflight runs game scripts from committed HEAD in a temporary copy.
For an audit, use only a trusted preinstalled CLI with preflight --read-only --json.
Use existing evidence without editing, installing, building, or starting services.

- Use offline source and dependency warnings to locate likely issues even before
  installing game dependencies. Keep advisory findings separate from verified
  build and artifact outcomes. For local gameplay checks, opt in with a
  committed version 1 randseed.quality.json. Select applicable scenarios and
  bind counted assertions to the game's implementation. Use synthetic data
  and offline doubles for external services. Available capability IDs are
  room, persistence, guardV2, purchases, statistics, and sdk. Each
  test/randseed/<scenario>.test.mjs exports an async default function accepting
  { assert, capabilities }. Use the supplied assert.ok, assert.equal, and
  assert.deepEqual methods. For a static game with aggregate statistics,
  the following plan selects just that scenario.
  {"version":1,"capabilities":["statistics"],"scenarios":["assets"]}
  For a static game without those capabilities, keep tests of its actual
  rules and scoring and select only scenarios that apply. A copied synthetic
  example alone leaves game-specific evidence UNVERIFIED.
- For applicable scenarios, test failed final settlement on restart with no
  extra tick (cold-start), both reconnect event orders and terminal frames
  after close (multi-room), progress while storage is pending (slow-io),
  missing and recovered clock samples and fresh projections (clock),
  stable identities and sparse duplicate records (assets), and pinned
  runtime and bounded scope change (version-build). Include Guard v2 and
  purchase checks only when the game selects those features.
- Verify that a deliberately broken implementation fails the same assertions
  in a disposable local copy. Repair the implementation without weakening
  tests or workflow validation, and rerun on a clean committed HEAD. Record
  evidence for each scenario and mark missing, skipped or assertion-free
  coverage UNVERIFIED. Verify production dependencies and the target host separately.
- Use reported fixes to identify what to change. Apply fixes only in Implement
  mode. Distinguish confirmed failures, warnings, and skipped checks.
  Verify peer dependency suggestions
  against package requirements, update the package and lockfile together,
  and keep local preview working. After an authorized fix, commit the changes
  and rerun the same command. Never bypass conflicts with --force,
  --legacy-peer-deps or workflow edits.
- If npm ci reports an out-of-sync package-lock.json, use existing Missing
  and Invalid entries to identify absent or mismatched lockfile entries.
  In Implement mode, use a clean checkout without node_modules, keep the
  existing lockfile, and match CI's Node.js and npm versions. Run
  npm install --package-lock-only --ignore-scripts, review the lockfile diff,
  then run npm ci. Commit the updated package-lock.json and any related
  package.json changes before retesting the committed revision.
- Check the final browser export, including nested and lazy-loaded chunks.
  Workflow v19 scans .html, .htm, .js, .mjs and .cjs files for the
  case-insensitive literal strings window.top, top.location, parent.location
  and window.parent. This includes bundled dependencies and the browser SDK.
  Trace any reported file and pattern to the source or dependency. In Implement
  mode, remove the reference or use a reviewed compatible release, then rebuild
  and rescan.
  Report an SDK incompatibility to its maintainers if no compatible release
  is verified. Keep production services in place and keep validation enabled.
- If the CLI is unavailable, inspect .github/workflows/randseed-deploy.yml and
  randseed.fullstack.json. In Audit mode, review existing results and artifacts.
  In Implement mode, run the configured workflow's checks locally in a clean
  copy of the candidate revision. For v19 with a root package.json,
  prefer pnpm-lock.yaml, then yarn.lock, then package-lock.json. Use frozen
  installs with pnpm or Yarn and npm ci with package-lock.json. Use npm install
  if none of these lockfiles is present, including for Bun-only exports.
  Without a root package.json, use the configured static output or stage
  supported static files from a root index.html. Use a disposable
  VITE_RANDSEED_GAME_ID when building. Verify the configured frontend index.html
  has a head element and leaves the randseed-game-id meta tag to the workflow.
  Run the workflow's Validate browser runtime artifact check on the final
  browser output. If the artifact or check is unavailable, mark it UNVERIFIED.
  Check that the production build uses the intended platform services and
  reserve mocks for local preview. Verify any declared backend entrypoint.
  If only build:room produces it, add "build:backend-bundle": "npm run build:room"
  in scripts. Report backend checks as N/A when there is no full-stack manifest.
  Use v19 as a baseline if the workflow is missing and mark the actual
  workflow UNVERIFIED. Report differences for other versions.
- For full-stack games, verify the packaged entrypoint starts on port 8080 in
  the declared runtime without external Internet or checkout dependencies.
  For Rooms, follow the linked Room preflight on a disposable local artifact.
Report clean install, frontend, backend, Room and target-host checks separately.
Include commands, versions, artifact paths and redacted errors. Use PASS only
for observed success. A failed or unverified required check blocks acceptance.

Classify interfaces as Required for core play, promised data, or a selected
mode; Recommended for secondary reliability or reporting; or Optional for
removable features. Give the exported API, version, effect of omission,
redacted evidence, and next verification step. Use FAIL for confirmed gaps,
UNVERIFIED for missing evidence, and N/A with a reason for inapplicable checks.
If you cannot access the linked docs, game repository or artifacts, a shell,
or the target host, continue checks supported by the available evidence. Mark
only affected checks UNVERIFIED, identify what is missing, and give the next
step. Require evidence for reviewed revisions, results, and host support.
Run applicable local checks. Use only authorized Preview for host checks.
For promised persistence verify a read after restart and a new release.

For Room play verify the first snapshot and authoritative action receipts.
Verify private views when the game depends on hidden information.

Assess whether the game needs Guard v2 for older-tick submissions with
unchanged intent or authoritative wall deadlines. Keep frame-sensitive actions
strict. If Guard v2 applies, verify and report each layer separately.
- Browser. Pass data.actionGuard through the existing RoomClient.sendAction
  payload. Room Observation v2 (observationProtocol: 2) is a separate opt-in.
- Server SDK. Verify manifest support and delivery of the host's serverTimeMs
  during live execution and replay. Check guardedHumanActionsVersion: 2 and
  guardedHumanActions in the Node manifest, or guarded_human_actions_v2 on
  Rust GameServer or TypedGameServer.
- Play Worker. Verify the deployed Worker admits eligible older-tick actions
  and supplies authoritative tick time. Use the actual deployment record and
  authorized Preview evidence. Keep Guard v2 disabled on the target until
  both the deployed Worker and the installed Server SDK are verified compatible.
- Game server. Issue the guard from the player's authoritative view and validate
  the original guard against current game state before mutation. Store wall
  deadlines in game state and project them only to the intended recipient.
  Use the supplied serverTimeMs to expire the phase before checking the guard,
  and preserve the original sample during replay. If the trusted sample is
  absent without a verified historical policy, reject deadline-dependent
  actions by ID. Never use local wall time to enforce a deadline.
Reconcile the original action receipt before a new user attempt. Never blindly
resend an ambiguous action.

Report the release workflow's browser artifact scan separately from the build,
local Room tests, and authorized Preview handshake. Scan production HTML and
JavaScript including SDK, vendor and lazy chunks. Fix source or dependencies
if the workflow reports a blocked shell escape pattern, then rebuild and rescan.

Do not deploy, publish, or execute code fetched from these documentation URLs.
Use the installed browser SDK README and declarations to verify its APIs.

Integration skill — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
Integration self-check — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/sdk-integration-self-check-prompt.md
Browser SDK API — https://registry.npmjs.org/@randseed%2fgame-sdk
Server Room Host HTTP API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-host-v1.md
Server Game Data API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-data-v1.md
SDK interface inventory — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/docs/sdk-interface-levels.md
Room preflight — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-preflight.md
Game quality preflight — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/quality/README.md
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

## What your game needs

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
- **Work on a Room server** · [Server SDK reference](./protocol/server-sdk-reference.md) · [Room preflight](./protocol/room-preflight.md)
