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
- From the game root, run randseed preflight for read-only configuration
  checks when available. Before installing game dependencies, use
  node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight instead.
  In Implement mode, add --build --json to check a trusted, committed HEAD
  through packaging on Linux with Node.js 24. Use manual checks below for
  missing evidence, including runtime startup, Room behavior, and host support.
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

### Run the CLI from the game root

With a reviewed `@randseed/server-sdk` Git revision that includes the CLI,
run `./node_modules/.bin/randseed preflight`. You can also run these commands
using Node.js 20+ and a reviewed checkout of this SDK, even before installing
game dependencies or for a game without a Node.js server.

```sh
node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight
node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight --build --json
```

- The default mode reads current files and checks the v19 workflow header,
  deployment mode, manifest and package-manager selection.
- `--build` exports committed `HEAD` to a temporary directory and excludes
  uncommitted changes. Use Linux, Node.js 24, Git, tar, and the package manager,
  toolchain and registry access the game requires. Dependency and build
  scripts run with your local permissions. Use trusted projects only.
- The build report covers dependency installation, frontend output and, for
  full-stack games, the default v19 archive's manifest and entrypoint.
  Missing or unsupported workflows, unavailable tools or registry access,
  and scripts targeting the custom `/tmp/randseed-backend-package.tar.gz`
  output can produce `UNVERIFIED`.
- `--json` outputs one object with `scope` (`inspect` or `build`),
  `revision` (commit SHA or `null`), and `checks`. Each check has
  `stage`, `status` (`PASS`, `FAIL`, `UNVERIFIED`, or `N/A`), `code`,
  and `message`. Exit `0` means the selected checks passed or were
  inapplicable. Exit `1` means a check failed. Exit `2` means invalid usage
  or missing evidence when no check failed.

The CLI covers a subset of GitHub Actions checks through packaging. Verify
startup in the declared runtime. For Room games, use `randseed-room` against a
separately started local server and verify host behavior in an authorized Preview.

### Manual npm fallback

If your SDK revision lacks the CLI, you can check both outputs manually.
For an npm game with a committed `package-lock.json` and
a separate backend build script, run this in a clean, disposable Linux
checkout you trust with Node.js 24.
Adjust the paths to match the game. `npm ci` replaces local dependencies.

```sh
export VITE_RANDSEED_GAME_ID=local-game && npm ci && npm run build &&
  test -s dist/index.html && npm run build:backend-bundle && test -s build/server.mjs
```

This example checks file presence for an entrypoint of `server.mjs` built
under `build/`. Also verify startup in the [declared runtime](./protocol/server-sdk-reference.md#supported-server-languages--fixed-runtimes).
Use [Room preflight](./protocol/room-preflight.md) for a running local Room.
The SDK repository's `npm run sdk:preflight` exercises SDK examples only.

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
