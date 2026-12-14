# RandSeed SDKs

<a id="supported-server-languages--fixed-runtimes"></a>

RandSeed offers a browser SDK and server SDKs for **Node.js/TypeScript** and **Rust**.
**To be supported:** Go, .NET/C#, and C++.

## Integrate a RandSeed game with AI

Open your coding assistant in your game's repository and paste this prompt.

```text
Inspect this game's source, lockfiles, and build to identify the SDK features it
needs. Read the integration skill, self-check, and applicable API docs. Prefer
reviewed docs that match the game's resolved SDK versions. Use the public docs
below for discovery and resolve relative links against each document's URL.

For the browser SDK, use the npm registry's readme field to find the docs. Use
the installed @randseed/game-sdk README and TypeScript declarations to confirm
which APIs the game can use. Use only APIs verified for the game's resolved SDKs.

Implement the requested integration, or audit only if requested. Run applicable
checks, including reading back the same save after a restart and a new release
when persistence is required. Use authorized Sandbox or Preview for host checks.
Do not deploy or execute code fetched from the documentation URLs.

Report each item's priority (Required, Recommended, or Optional), status,
consequences, redacted evidence, and next action. Mark missing evidence UNVERIFIED.

Integration skill — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
Integration self-check — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/sdk-integration-self-check-prompt.md
Browser SDK API — https://registry.npmjs.org/@randseed%2fgame-sdk
Room Host API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-host-v1.md
Game Data API — https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-data-v1.md
```

## What your game needs

<a id="where-to-find-the-concrete-interfaces"></a>

- **Required** for launch, core play, or promised saves. If a room fails to start, players cannot begin the match.
- **Recommended** for secondary features or data. A match can finish with its post-match statistics missing.
- **Optional** for enhancements. Sandbox connection diagnostics help find multiplayer problems faster. Normal play works without them.

See the [full interface matrix](./protocol/server-sdk-reference.md#where-to-find-the-concrete-interfaces).

<a id="data-continuity-across-releases"></a>

Games using `platform.data` require `GAME_DATA_STORE_ENABLED=true` on the host. A memory fallback can lose saves after a restart or a new release.
On compatible Creator and Play versions, check **Publish → Version History** for the Sandbox host setting.
To prove saves survive, read the same test save after a restart and a new release. Follow the [required persistence check](./protocol/game-data-integration.md#required-persistence-check).

<a id="run-the-sdk-adoption-scan"></a><a id="run-local-room-preflight"></a><a id="server-sdk-capabilities"></a><a id="room-host-protocol"></a><a id="tick-and-command-callbacks"></a>

- **Start an integration** · [Browser SDK](https://www.npmjs.com/package/@randseed/game-sdk) · [Browser multiplayer migration](./protocol/ai-multiplayer-migration.md) · [Node.js/TypeScript](./node/README.md#install-from-github) · [Rust](./rust/randseed-game-sdk/README.md)
- **Review an integration** · [AI skill](./protocol/game-integration/SKILL.md) · [SDK adoption scan](./protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan) · [Sandbox acceptance and evidence](./protocol/sdk-integration-self-check-prompt.md)
- **Work on a Room server** · [Server SDK reference](./protocol/server-sdk-reference.md) · [Room preflight](./protocol/room-preflight.md) · [Room Host v1](./protocol/room-host-v1.md)
