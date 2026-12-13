# RandSeed SDKs

<a id="supported-server-languages--fixed-runtimes"></a>

RandSeed offers a browser SDK and server SDKs for **Node.js/TypeScript** and **Rust**.
**To be supported:** Go, .NET/C#, and C++.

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

## Integrate a RandSeed game with AI

Paste this prompt into your coding assistant from your game's repository.

```text
Inspect this game's source, lockfiles, and build. Identify what it needs,
including saves that must survive restarts and releases. Follow a reviewed
local copy of protocol/game-integration/SKILL.md when available. Use the
public URL below to find the skill otherwise. Run applicable checks against
the SDK versions this game resolves. Report priorities, results, redacted
evidence, impact, and next steps. Use only authorized Sandbox or Preview for host checks. Do not deploy.
https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
```

<a id="run-the-sdk-adoption-scan"></a><a id="run-local-room-preflight"></a><a id="server-sdk-capabilities"></a><a id="room-host-protocol"></a><a id="tick-and-command-callbacks"></a>

- **Start an integration** · [Browser SDK](https://www.npmjs.com/package/@randseed/game-sdk) · [Browser multiplayer migration](./protocol/ai-multiplayer-migration.md) · [Node.js/TypeScript](./node/README.md#install-from-github) · [Rust](./rust/randseed-game-sdk/README.md)
- **Review an integration** · [AI skill](./protocol/game-integration/SKILL.md) · [SDK adoption scan](./protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan) · [Sandbox acceptance and evidence](./protocol/sdk-integration-self-check-prompt.md)
- **Work on a Room server** · [Server SDK reference](./protocol/server-sdk-reference.md) · [Room preflight](./protocol/room-preflight.md) · [Room Host v1](./protocol/room-host-v1.md)
