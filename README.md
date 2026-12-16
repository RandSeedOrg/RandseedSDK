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

Open your coding assistant in your game's repository and paste one of these
prompts. The browser SDK is the public `@randseed/game-sdk` npm package. The
Node server SDK is the private root package `@randseed/server-sdk` installed
from this public Git repository at a reviewed full commit SHA. Rust uses the
`randseed-game-sdk` crate pinned in Cargo.

The prompts use the published `main` documentation URLs. The new inventory
URL becomes available when this guide reaches `main`. Until then, review the
[checked-out interface inventory](./docs/sdk-interface-levels.md).

### Implement an integration

```text
Inspect my game, lockfiles, built artifacts, and target host. Confirm the
browser npm package and the pinned Node or Rust server SDK separately.
Implement only the integration I requested. Classify public interfaces as
Required for core play, promised data, or an opted-in mode; Recommended for
secondary reliability or reporting; Optional for removable enhancements.
For each, cite the installed API, explain omission impact, and run the
applicable local checks. Use authorized Preview for host checks only. For
Room actions verify the first snapshot, authoritative receipts, private views,
and recovery. When feature-gated behavior is needed, verify both SDK and host.
Mark missing evidence UNVERIFIED. Do not deploy or publish.

SDK interface inventory — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/docs/sdk-interface-levels.md
Room preflight — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-preflight.md
```

### Audit an existing integration

```text
Audit my game without editing, deploying, or publishing. Verify the resolved
browser npm package and pinned server SDK in each actual artifact. Compare
the installed exports against my game's enabled modes and host requirements.
Return Required / Recommended / Optional, omission impact, redacted evidence,
and the next verification step per interface. Mark missing evidence
UNVERIFIED. For promised persistence verify readback after restart and a new
release in an authorized environment.

SDK interface inventory — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/docs/sdk-interface-levels.md
Integration self-check — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/sdk-integration-self-check-prompt.md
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
Contributors changing a public SDK interface must update that inventory
against the exported code and applicable host contract.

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
