---
name: randseed-game-integration
description: Integrate a RandSeed game, including multiplayer, game-owned data, and Sandbox acceptance.
---

# RandSeed Game Integration

Inspect the actual game and user request first. Identify its language, runtime,
deployment mode, installed SDKs, and requested capabilities. Read the
applicable guides and use contracts and types matching the installed
artifacts. The skill on `main` is a documentation entry point.

For new game servers, use [Node.js/TypeScript](../../node/README.md) or
[Rust](../../rust/randseed-game-sdk/README.md). Go, .NET/C#, and C++ are
**To be supported**. For an existing integration in one of those languages,
use its reference docs and verify the resolved artifacts and target host.

For the browser, use the npm `@randseed/game-sdk` resolved by the game. For
Node.js servers, follow the [Git installation and migration guide](../../node/README.md#install-from-github).
For installation or upgrade, discover and review the exact Git commit before
running npm. Install only that reviewed revision.
Check that the game lockfile resolves `@randseed/server-sdk` to the public
RandseedSDK repository root and verify the full Git commit recorded in the
lockfile, installed APIs and CLI. A docs revision, branch name, package version
(including `0.0.0-git`), or local Gamecreator workspace cannot establish
the game's Node SDK identity or contract. Mark mismatches `FAIL` and
unavailable evidence `UNVERIFIED`.

## Verify browser SDK and Player Shell compatibility

Follow the [browser upgrade guide](../../README.md#upgrade-the-browser-sdk-for-the-player-shell).
Before pinning a browser SDK that uses the document channel, confirm the
compatible version is published and the target Play Worker and Player Shell
support it. Remove direct parent-window access. Enable Runtime Shell features
after `RuntimeClient.connect()` succeeds and the required capabilities are
present. Report `HOST_UNAVAILABLE` as a live connection failure and keep mocks
behind an explicit local preview mode.

Room and Agent can start independently of `RuntimeClient`. For Shell-assisted
Room session renewal, verify a connected `RuntimeClient` for the same game and
the advertised `room.refreshSession` capability. Use the release workflow's
browser artifact scan on the production build, including dependencies and lazy
chunks. Report build, scan, local Room and authorized Preview evidence
separately. Source or local success leaves target-host support `UNVERIFIED`.

## Use the managed Shell origin

In hosted games, omit `RuntimeClientOptions.hostOrigin` and pass `undefined`
as the second argument to `AgentGameBridge`. Let the SDK resolve the Shell
origin through its managed channel. Keep origin lookup and environment
mapping out of game code, including private channel access, application
environment variables, and custom referrer parsing.

With `@randseed/game-sdk` 0.19.0, TypeScript and the constructors reject every
non-`undefined` Shell origin argument, including one that matches the Shell.
Existing deployed bundles continue using the SDK version they were built with.

For a game that controls readiness and uses the single-player Agent bridge,
use the platform Game ID and the game's synchronous Agent adapter.

```js
const runtime = new RuntimeClient({ readinessMode: "game" });
await runtime.connect();
const bridge = new AgentGameBridge(gameId, undefined, adapter);
bridge.start();
// Once the first playable screen can accept input:
runtime.markReady();
```

Call `bridge.stop()` and `runtime.disconnect()` during teardown. Keep the
Room and Archive `baseUrl` at the default `./` where possible so Play requests
retain the current game's Sandbox or Preview path. Any explicit base must stay
on the same Play origin and preserve that game deployment path.

## Run the SDK adoption scan

For an SDK integration, run `sdk-adoption.mjs` from the game root
using the installed, reviewed Server SDK or a separate reviewed RandseedSDK
checkout. The [SDK adoption scan instructions](../sdk-integration-self-check-prompt.md#sdk-adoption-scan)
give both commands. The scanner shares the Gamecreator v18 review rules and
reads source and browser build files without running game code. If neither
SDK location provides it, record the shared scan as `UNVERIFIED` and proceed
with the interface and behavior checks. Record scan evidence, applicability
to the game, and target-host behavior separately.

On compatible Creator and Play versions, open **Publish → Version History**
when the Sandbox upload is ready. Use **View SDK implementation scan for
this build** to see the build's adoption marks. Eligible full-stack rows
also show the current game data setting of the bound Sandbox host. If the
game uses `platform.data` and the setting is disabled, contact the host
owner. Reload Version History if the setting is unverified. When enabled,
still verify retention in the [required persistence check](../game-data-integration.md#required-persistence-check).

## Choose workflows

See the [Server SDK reference](../server-sdk-reference.md) for fixed
runtimes, concrete interfaces, and Room and data contracts.

- **Authoritative multiplayer migration:** use the
  [migration guide](../ai-multiplayer-migration.md). For human Room inputs,
  [choose guarded or strict per action](../ai-multiplayer-migration.md#choose-guarded-or-strict-room-actions).
- **Gameplay modes:** Use the [gameplay mode guide](../gameplay.md) to choose
  state-based, real-time, or hybrid input. If adopting the profile, use one
  `randseed.gameplay.json`, verify target support and test captured input and
  server rules in the selected `clock` scenario.
- **Full-stack Room allocation:** Prefer Open Room for new games. Preserve the
  game's requested policy and verify required capacity overflow on the target
  release. Follow the [allocation and browser build guide](../quality/README.md#choose-a-room-allocation-policy).
- **Room connection:** Use the [Room entry and readiness guide](../quality/README.md#design-room-entry-and-readiness)
  to choose when to connect, configure the verified target protocol, gate input
  on fresh state and verify reconnect and teardown.
- **Room profile UI:** When showing players, use the [public Room roster](../quality/README.md#display-public-room-profiles)
  with the active allocation and safe fallbacks. Verify the connected UI in
  authorized Preview.
- **Game-owned data, events, or reports.** Assess whether progression,
  inventory, rankings, or other records need to survive a restart or release.
  Check the game rules even when the implementation has no storage calls.
  For games using `platform.data` or needing durable records, run the
  [required persistence check](../game-data-integration.md#required-persistence-check).
  Have the deployment owner confirm `GAME_DATA_STORE_ENABLED=true` on the
  target host for `platform.data`, then verify readback after a restart and a
  new release in an authorized environment. Room-memory fallback can lose
  data, and local Room preflight leaves target persistence `UNVERIFIED`.
  Mark persistence `N/A` with a reason when neither condition applies.
  For events and reports, see the [data integration guide](../game-data-integration.md).
- **SDK integration:** use the
  [integration and acceptance guide](../sdk-integration-self-check-prompt.md).
  Run the [Room preflight](../room-preflight.md) against the current game's
  local server when applicable. Verify the deployed Sandbox only when requested
  and authorized. For Room diagnostics, follow the
  [panel instructions](../sdk-integration-self-check-prompt.md#sandbox-room-diagnostics).
- **Combined work:** use each relevant guide. Complete local migration checks
  before deployed acceptance. Static single-player games do not need a Room
  or server SDK unless they use those capabilities.

## Private Room quick start

For a new private Room on a compatible host, start from the authoritative
example in the resolved SDK checkout:

- [Node template and commands](../../node/README.md#run-the-authoritative-private-room-template).
  Set `playerViewMode: "private"` and `activeRosterVersion: 1` in the manifest.
- [Rust template and commands](../../rust/randseed-game-sdk/README.md#run-the-authoritative-private-room-template).
  Set `player_view_mode: Some(PlayerViewMode::Private)`, return `true` from
  `GameServer::active_roster_v1`, and use `run_game_server`.

Omitting the capability selects legacy behavior. The default private
projection schema v1 does not opt in. Use the SDK runner and `PlatformClient`
for host services.

Run `randseed-room doctor`, `validate`, and `integration` on your own
disposable game artifact with synthetic players and options. Match
`RANDSEED_GAME_ID` and `PORT` in both terminals. The CLI checks local identity,
manifest, and lifecycle. Keep target-host compatibility `UNVERIFIED` until
authorized Preview confirms startup, Join/Leave, assigned-seat rejoin, final
empty roster, and recipient-only delivery. An older host that omits the
required roster can fail with `400 WRONG_ROSTER` and blocks release. See
[Room preflight](../room-preflight.md) for both CLI command paths and
[Room Host v1](../room-host-v1.md#private-room-host-player-views) for the contract.

## Boundaries and evidence

- Run [deployment preflight](../../README.md#deployment-preflight) from the
  game root. Use the Git Server SDK's local bin or a separate trusted checkout
  or temporary install. Use the standalone npm CLI after verifying an
  official release. Implement changes within the authorized game repository,
  commit them when authorized, and run the default command on trusted
  committed `HEAD`. Fix findings, commit, and rerun. If the environment cannot
  run full preflight, continue authorized work where possible. Report full
  preflight as `UNVERIFIED`, name the blocker, and identify how to run it on
  the committed game in a trusted environment. When selecting `sdk`, verify
  applicable npm and Cargo resolutions.
  Verify the executable and a running Rust Room separately.
- Use the [game quality guide](../quality/README.md) to opt in to applicable
  local scenarios. Use the guide from the same reviewed SDK commit as the CLI.
  Include tests alongside newly implemented gameplay. Bind their counted
  assertions to actual game code with synthetic data and offline service
  doubles. Verify a deliberately broken implementation fails the same
  assertions. Record skips, missing assertions, and sample-only results
  as `UNVERIFIED`. Report target-host evidence separately.
- Keep gameplay authority and player identity on the trusted host; expose only
  public state and the recipient's own private data.
- Do not infer deployed behavior or availability from source, SDK methods, or
  successful builds. If evidence or access is unavailable, report
  `UNVERIFIED`; report inapplicable checks as `N/A` with a reason.
- Do not create platform endpoints, publish packages, deploy, test Public games,
  or exercise real-money flows without separate authorization. Never include
  credentials or private player data in reports.
- Report each interface as `required`, `recommended`, or `optional`. Describe
  what fails, which secondary data or functionality is lost, or what extra
  value the interface adds. Follow the [interface priorities](../sdk-integration-self-check-prompt.md#interface-priorities).
- Record preflight scope, revision, and exit status when known. Use `--json`
  to group findings by category and retain their priority and blocking status.
  Count each finding once and use its linked checks and fixes as evidence.
  Include file and line when known, repair steps, and verification scenarios,
  tools, and acceptance criteria. If findings are unavailable, summarize
  checks and fixes directly. Use the actual check results to establish what
  ran and verify Preview separately.
- Record `PASS`, `FAIL`, `UNVERIFIED`, or `N/A` with evidence and artifact
  identity. An applicable `required` check that fails or lacks evidence
  blocks acceptance. Do not equate queue acceptance or a timeout with an
  action's authoritative outcome.
