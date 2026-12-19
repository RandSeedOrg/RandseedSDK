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

Open your coding assistant in your game's repository and copy the prompt
below. Browser code uses the public npm package `@randseed/game-sdk`. A Node
server uses the private root package `@randseed/server-sdk` from this public
Git repository at a reviewed full commit SHA. Rust pins `randseed-game-sdk`
in Cargo.

The prompt uses published `main` documentation URLs. The new inventory link
becomes available on `main` after this guide merges. While reviewing a
branch, use its [checked-out interface inventory](./docs/sdk-interface-levels.md).

```text
Choose Implement mode for the requested integration or Audit mode to report
findings without editing. Inspect my game, lockfiles, and built artifacts.
For each artifact in use, verify the exact reviewed dependency:
- Browser: check the installed npm @randseed/game-sdk declarations and the
  version used to build the published browser bundle.
- Node: check the full Git commit SHA for @randseed/server-sdk from the public
  https://github.com/RandSeedOrg/RandseedSDK repository root against the
  lockfile and packaged server artifact.
- Rust: check the randseed-game-sdk revision in Cargo.lock and confirm the
  server executable was built with that revision.
In Implement mode, if the Node Server SDK lacks a required capability, upgrade
when a reviewed compatible full Git commit SHA is available. Update the
dependency and lockfile, rebuild, and verify the installed API and packaged
server. Run local checks even if target-host evidence is unavailable. Keep
Audit mode read-only.
Verify the target Play host before enabling a new game capability.
Documentation does not establish host support.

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
