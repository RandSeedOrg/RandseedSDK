# RandSeed SDKs

<a id="supported-server-languages--fixed-runtimes"></a>

Use the [browser SDK](https://www.npmjs.com/package/@randseed/game-sdk) to connect
your game to the Player Shell. For authoritative multiplayer, run your game
rules with the **Node.js/TypeScript** or **Rust** Server SDK.
**To be supported:** Go, .NET/C#, and C++.

**Room v2** is the browser-to-platform observation protocol. Browser SDK
`0.15.0` introduced support: opt in with `RoomClient({ observationProtocol: 2 })`
only where the target Play host admits v2. Without opt-in, browser observation
defaults to v1. The server still uses [Room Host HTTP v1](./protocol/room-host-v1.md)
and, when streaming, [Session Stream v1](./protocol/session-stream-v1.md);
switching the browser to v2 does not require a Server SDK upgrade.

## Upgrade the browser SDK for the Player Shell

Version `0.17.0` is a candidate for a dedicated Player Shell document channel.
The platform rolls out the Play Worker bootstrap first, then the matching
Player Shell. Confirm both are available on the target and the compatible
browser SDK version is published before upgrading and rebuilding the game.
Pin that exact npm version and commit the dependency and lockfile together.
Existing published bundles can keep using the legacy Shell bridge. New builds
must pass the workflow's current artifact checks.

1. Remove direct parent-window detection and messaging from the game.
   In a local Chess trial, the 0.16.6 SDK contributed blocked references.
   The candidate SDK removed those, and the scan still flagged two
   game-owned checks. Resolve the platform Game ID and trusted host origin
   to configure the client. Set the bridge's connected state only after
   `RuntimeClient.connect()` succeeds. Check `getCapabilities()` before
   enabling Shell controls. On `HOST_UNAVAILABLE`, show an unavailable or retry
   state. Use mocks only in an explicitly selected local preview.
2. From a clean, trusted checkout of the release commit, run the
   [deployment preflight](#deployment-preflight). Make sure it includes the
   release workflow's **Validate browser runtime artifact** check. If you run
   the short npm build and file checks, run the artifact check separately.
   Workflow v19 scans `.html`, `.htm`, `.js`, `.mjs` and `.cjs` output files,
   including SDK, vendor and lazy-loaded chunks, for the case-insensitive
   literals `window.parent`, `window.top`, `parent.location` and `top.location`.
   On failure, trace the file to its source or dependency, fix it, rebuild
   and rescan.
3. Verify the real handshake, required capabilities and gameplay readiness in
   authorized Preview. Record build, artifact scan, local Room and target-host
   results separately.

## Integrate a RandSeed game with AI

Paste the entire block into any coding assistant working on your game, including
Google AI Studio, Codex, or Claude Code. Choose **Implement** to change the game
or **Audit** for a read-only review. If the assistant only has a preview, use
a clean checkout of the exported repository to verify the deployment build.

```text
Choose Implement mode for the requested integration or Audit mode to report
findings without editing. Inspect my game, lockfiles, and built artifacts.
Read the linked integration skill and self-check. Use main for discovery
and verify each artifact against the reviewed dependency used by this game.
- Browser. Verify the @randseed/game-sdk npm version and declarations used
  to build the published browser bundle.
  For a version that uses the document channel, confirm the target Play Worker
  and Player Shell support it and verify the version is published before pinning
  it and updating the lockfile. Replace direct parent-window detection with
  platform Game ID and trusted host origin configuration. Await RuntimeClient.connect()
  and check capabilities before enabling Shell features. Treat HOST_UNAVAILABLE
  as a live connection failure. Keep mocks in explicitly selected local preview.
  Room and Agent can start independently. Shell-assisted Room session renewal
  requires a connected RuntimeClient for the same game with room.refreshSession.
- Node. In Implement mode, install the private @randseed/server-sdk package
  from the public https://github.com/RandSeedOrg/RandseedSDK repository root
  at a reviewed full Git commit SHA. Verify the lockfile and packaged server
  against that SHA.
- Rust. Check the randseed-game-sdk revision in Cargo.lock and confirm the
  server executable was built with that revision.
In Implement mode, if the Node Server SDK lacks a required capability, upgrade
when a reviewed compatible full Git commit SHA is available. Update the
dependency and lockfile, rebuild, and verify the installed API and packaged
server. Run local checks even if target-host evidence is unavailable. Keep
Audit mode read-only.
Verify the target Play host before enabling a new game capability.
Documentation does not establish host support.

Check deployment from the game repository, even if the editor preview works.
Inspect .github/workflows/randseed-deploy.yml and randseed.fullstack.json.
If the workflow is missing, use the v19 steps below as a local baseline and
mark the actual workflow UNVERIFIED. Report any differences for other versions.
- In Implement mode, use a clean disposable copy of the candidate revision
  without cached node_modules or stale build outputs. Only run trusted game
  scripts. In Audit mode, use existing evidence for all steps below. Do not
  install, build, start a server or run state-changing tests.
- For a root package.json, v19 builds on Linux with Node.js 24. Follow the
  first matching lockfile. Set VITE_RANDSEED_GAME_ID to a disposable ID
  before building. Reproduce the matching commands in Implement mode.
  pnpm-lock.yaml  -> corepack enable && pnpm install --frozen-lockfile && pnpm run build
  yarn.lock       -> corepack enable && yarn install --frozen-lockfile && yarn build
  package-lock.json -> npm ci && npm run build
  Otherwise v19 runs npm install && npm run build. A bun.lock or bun.lockb
  alone takes this fallback, including in Google AI Studio exports. Flag mixed
  lockfiles. For an npm migration, resolve peer conflicts, generate and include
  package-lock.json, then repeat with npm ci. Keep local preview working.
  Do not bypass conflicts with --force, --legacy-peer-deps or workflow edits.
- Without package.json, use the configured static output if it contains
  index.html. Otherwise, stage supported static files from a root index.html.
- For every frontend, verify index.html in the configured output directory,
  with a head element for platform metadata and no reserved randseed-game-id
  meta tag. Verify the production build uses the intended game services.
- With randseed.fullstack.json, verify backend.runtime and backend.entrypoint.
  After the frontend build, v19 runs npm run build:backend-bundle when the
  hook is defined, or the Cargo release build for the Rust path. If the
  default build already produces the Node entrypoint, the hook is optional.
  If only build:room produces it, add "build:backend-bundle": "npm run build:room"
  in scripts. Verify the packaged entrypoint starts on port 8080 in the
  declared runtime without external Internet or checkout dependencies.
  Without the full-stack manifest, report backend checks as N/A.
- For Rooms, follow the linked Room preflight on a disposable local artifact.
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
```

## Deployment preflight

**Available today.** For an npm game with a committed `package-lock.json` and
a separate backend build script, check both outputs with the command below.
Run it in a clean, disposable Linux checkout you trust with Node.js 24.
Adjust the paths to match the game. `npm ci` replaces local dependencies.

```sh
export VITE_RANDSEED_GAME_ID=local-game && npm ci && npm run build &&
  test -s dist/index.html && npm run build:backend-bundle && test -s build/server.mjs
```

This example checks file presence for an entrypoint of `server.mjs` built
under `build/`. Also verify startup in the [declared runtime](./protocol/server-sdk-reference.md#supported-server-languages--fixed-runtimes).
Use [Room preflight](./protocol/room-preflight.md) for a running local Room.
The SDK repository's `npm run sdk:preflight` exercises SDK examples only.

### Proposed command for game repositories

**Proposal for a future release.** Run `randseed preflight` from the game
repository root to inspect the current files without installing or building.
The proposed `--build` flag would use a disposable copy of trusted
`HEAD` and need Git, Linux, Node.js 24, the workflow-selected package manager,
and any toolchain or registry access required by the game.

| Stage | Expected behavior |
| --- | --- |
| Inspect | Report the commit, workflow version, install command and deployment mode. Flag mixed lockfiles, unsupported workflow versions and invalid full-stack manifests. |
| Build with `--build` | Follow v19's dependency installation and frontend build or staging. Check the output and identify the failing stage on errors such as peer dependency conflicts. |
| Check backend with `--build` | For full-stack games, run the applicable backend build and check that it produces the declared entrypoint for packaging. |
| Report | Print redacted per-stage results and next steps. Offer `--json` for automation. Exit 0 when all required checks in the selected scope pass, 1 on a confirmed required failure, or 2 when required evidence is missing and no required failure was observed. |

An inspection pass covers configuration only. Build execution requires
`--build`. Local Room startup and integration remain available through
`randseed-room`. Target-host behavior requires separate verification.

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
