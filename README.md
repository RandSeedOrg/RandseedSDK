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
   `RuntimeClient.connect()` succeeds. For each opted-in feature that depends
   on a Shell capability, verify that the connected host advertises it before
   enabling the control. For fullscreen, use
   `client.getCapabilities().includes("display.requestFullscreen")` to decide
   whether to enable the control that calls `client.display.requestFullscreen()`.
   Keep the control unavailable when the capability is missing or unverified.
   Handle a declined request or an error after enabling the control. If a
   request returns `CAPABILITY_UNAVAILABLE`, make its control unavailable.
   On `HOST_UNAVAILABLE`, show an unavailable or retry state. Use mocks only
   in an explicitly selected local preview.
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
Google AI Studio, Codex, or Claude Code. Add the game goals and required
capabilities. Choose **Implement** for a new game or an authorized repair, and
**Audit** for a read-only review. If the assistant only has a preview, use a
clean checkout of the exported repository to verify the deployment build.

```text
Use my game goals and choose Implement mode for a new game or authorized
repair. Use Audit mode to report findings without editing. For a new game,
plan the minimal playable experience and set up its deployment and tests
from the first change. For an existing game, inspect its source, lockfiles,
and available results. Keep the intended gameplay and production backend.

Read the linked integration skill and self-check. Use main for discovery.
Verify the game and its artifacts against the resolved dependency revisions.
Use the CLI and docs from the same reviewed SDK commit. Verify publication
and target-host support before choosing a new browser SDK release.
For changes that are not merged or released, main may lack the quality
checks described here. Use a trusted checkout of the reviewed candidate
and its matching docs, and record its commit.

In Implement mode, discover the official Git SDK candidate in a separate
directory before installing or refreshing the Node Server SDK, or before
preparing a local CLI checkout. This step fetches source without running it.
  sdk_sha=
  sdk_dir="$(mktemp -d)" &&
    git clone --no-checkout --single-branch --branch main https://github.com/RandSeedOrg/RandseedSDK.git "$sdk_dir" &&
    sdk_sha="$(git -C "$sdk_dir" rev-parse --verify 'refs/remotes/origin/main^{commit}')" &&
    printf '%s\n' "$sdk_sha"
Stop here to review that exact commit's source, package.json, prepare and
build scripts, package-lock.json, and dependencies. Use git show to inspect
the commit without executing it. Continue only once that commit is reviewed.
Keep sdk_dir and sdk_sha in the same shell. If any step fails or review
evidence is missing, stop and report UNVERIFIED.

Declare only the capabilities the game needs. A static game can ship a browser
export with no room or server. Add Room for authoritative multiplayer,
persistence for promised durable data, purchases when explicitly required,
and Guard v2 only after verifying its prerequisites and need.
Respect the intended player count. When online play is required and the
count is unspecified, allow one player to start and others to join later.
Apply each of the following Browser, Node, and Rust requirements only when the
game uses that SDK or server technology.
- Browser. When using @randseed/game-sdk, verify its npm version and declarations used
  to build the published browser bundle.
  Run npm view @randseed/game-sdk dist-tags --json to find the published
  candidate. In Implement mode, after confirming latest works with the
  target host, run npm install --save-exact @randseed/game-sdk@latest and
  verify the resolved version in the lockfile. Keep an already verified
  compatible version when latest is unsuitable.
  For a version that uses the document channel, confirm the target Play Worker
  and Player Shell support it and verify the version is published before pinning
  it and updating the lockfile. Replace direct parent-window detection with
  platform Game ID and trusted host origin configuration. Await RuntimeClient.connect().
  Before enabling an opted-in Shell feature, verify that the host advertises
  any required capability. Use RuntimeClient.getCapabilities() to read the
  host's list. Keep dependent controls unavailable if the capability is
  missing or unverified, or if a request returns CAPABILITY_UNAVAILABLE.
  Treat HOST_UNAVAILABLE as a live connection failure. Keep mocks in
  explicitly selected local preview.
  Room and Agent can start independently. Shell-assisted Room session renewal
  requires a connected RuntimeClient for the same game with room.refreshSession.
- Node. In Implement mode for a Node backend, install only the exact commit
  reviewed above. From the game server project in the same shell, run:
  test -n "${sdk_dir:-}" && test -n "${sdk_sha:-}" &&
    test "$(git -C "$sdk_dir" rev-parse --verify 'HEAD^{commit}')" = "$sdk_sha" &&
    npm install --save-exact "git+https://github.com/RandSeedOrg/RandseedSDK.git#${sdk_sha}" --no-audit --no-fund
  The install can execute the reviewed package's prepare and build scripts.
  Confirm the lockfile resolves the official Git root to that same full commit SHA.
  Commit package.json and the lockfile together and use npm ci for normal
  validation of the reviewed lock. For an intentional update, discover and
  review the next commit before rerunning the install command with that SHA.
  If the Node Server SDK lacks a required capability, verify the replacement
  commit, rebuild, and verify installed and packaged support.
- Rust. Verify the randseed-game-sdk Git identity in Cargo.lock, then build
  the server executable with cargo build --locked. Check the packaged
  entrypoint and run local Room checks separately when applicable.
Verify the target Play host before enabling a new game capability.
Documentation does not establish host support.

Check deployment from the game repository, even if the editor preview works.
- In Implement mode, run the selected CLI from the game root on Linux with
  Node.js 24. It runs trusted scripts from committed HEAD through packaging
  in a temporary copy. If the Git Server SDK is installed, run
  ./node_modules/.bin/randseed preflight. After an official public release of
  the standalone CLI, verify the registry release, then use
  npx --yes @randseed/cli@latest preflight where appropriate. The first npx run
  can download the CLI. Before the standalone release, use the same reviewed
  Git checkout without installing the Server SDK in the game. Once review
  is complete, run this from the game root in the same shell:
  test -n "${sdk_dir:-}" && test -n "${sdk_sha:-}" &&
    test "$(git -C "$sdk_dir" rev-parse --verify 'HEAD^{commit}')" = "$sdk_sha" &&
    git -C "$sdk_dir" checkout --detach "$sdk_sha" &&
    sdk_status="$(git -C "$sdk_dir" status --porcelain)" && test -z "$sdk_status" &&
    npm --prefix "$sdk_dir" ci --ignore-scripts &&
    npm --prefix "$sdk_dir" run build &&
    node "$sdk_dir/node/bin/randseed.mjs" preflight
  In Audit mode, use only an already available trusted local CLI and add
  --read-only to inspect current files. Use --json for a structured report.
  Use existing evidence. Do not install dependencies, run builds, start
  servers or run state-changing tests.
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

## Deployment preflight

### Run the CLI from the game root

With the CLI from a reviewed `@randseed/server-sdk` Git revision, run this
from the root of a trusted game repository.

```sh
./node_modules/.bin/randseed preflight
```

Before installing game dependencies, use a separate SDK checkout. Follow
the [discovery and review steps](./node/README.md#install-from-github) to
set `sdk_dir` and `sdk_sha` without executing unreviewed code. Once that
commit is reviewed, run from the game root in the same shell.

```sh
test -n "${sdk_dir:-}" && test -n "${sdk_sha:-}" &&
  test "$(git -C "$sdk_dir" rev-parse --verify 'HEAD^{commit}')" = "$sdk_sha" &&
  git -C "$sdk_dir" checkout --detach "$sdk_sha" &&
  sdk_status="$(git -C "$sdk_dir" status --porcelain)" && test -z "$sdk_status" &&
  npm --prefix "$sdk_dir" ci --ignore-scripts &&
  npm --prefix "$sdk_dir" run build &&
  node "$sdk_dir/node/bin/randseed.mjs" preflight
```

After an official public release of the standalone package, you can also
run `npx --yes @randseed/cli@latest preflight`. Verify the registry release
first and record the resolved CLI version. It can download the CLI on its
first run and does not install a Server SDK in the game.

- The default exports committed `HEAD` to a temporary directory and checks
  dependency installation, frontend output including the v19 browser runtime
  artifact rules, and the default v19 backend package when applicable.
  Use Linux, Node.js 24, Git, tar, and the package manager, toolchain and
  registry access the game requires. Scripts run with your local permissions.
  Commit the changes you want to check.
- `--read-only` uses Node.js 20+ to inspect current files without running game
  scripts. `--build` is an alias for the default and conflicts with
  `--read-only`. For a read-only audit, use a trusted CLI already available
  locally and avoid fetching or installing packages during the audit.
- Both modes report advisory source and dependency findings, even without a
  game quality plan. For example, `WARNING src/main.js:2 (SOURCE_SHELL_ESCAPE)`
  points to direct window access and suggests the browser SDK host connection.
  The final v19 artifact check still applies. Source hints and preliminary npm
  lock checks can help before a build and do not change the exit status by themselves.
- To add local gameplay evidence, follow the [game quality guide](./protocol/quality/README.md).
  A committed `randseed.quality.json` selects required scenarios after a
  verified build and can request a synthetic Room probe for a supported Node
  package. Run only trusted code with synthetic inputs and local fakes.
  Without a plan the existing deployment exit behavior applies and local
  gameplay remains unverified.
- For Rust, use the same distribution paths for deployment inspection.
  Run `cargo build --locked` to verify the Rust build and package the
  declared executable. Start a disposable Rust Room server separately
  for the local Room checks.
- The report distinguishes confirmed failures, warnings and skipped checks.
  Fixes identify the file and, when supported by the evidence, the field,
  current value, required value or range, and a suggested replacement.
  Review the suggested action, make any changes yourself, commit them and
  rerun preflight. Raw tool logs are excluded from the report.
- For an out-of-sync `package-lock.json`, the report can summarize npm's
  `Missing` and `Invalid` entries. Keep the lockfile in a clean checkout
  without `node_modules` and use CI's Node.js and npm versions. Run
  `npm install --package-lock-only --ignore-scripts`, review the diff and
  verify with `npm ci` before committing the lockfile and any related
  `package.json` changes.
- For a blocked shell escape pattern, use the reported artifact path and
  pattern to trace the reference to game source or a dependency. The required
  v19 scan includes vendor and SDK code in the final browser output. Remove
  the reference or use a reviewed compatible release, then rebuild. If the
  SDK has no verified compatible release, report the incompatibility to its
  maintainers.
- `--json` returns `scope` (`inspect` or `build`), `revision` (commit SHA or
  `null`), `checks` and `fixes`. Checks have `stage`, `status` (`PASS`, `FAIL`,
  `UNVERIFIED` or `N/A`), `code` and `message`. Fixes have `kind` (`error` or
  `warning`), `code`, `file`, `reason` and `action`, plus any of `line`, `field`,
  `current`, `required` and `suggested` that apply. Quality checks add a `group`.
  Scenario execution can include a test `file` and `assertions` count.
- Exit `0` means the selected checks passed or were inapplicable. Exit `1`
  means a check failed. Exit `2` means invalid usage or missing evidence
  when no check failed. Missing or unsupported workflows, unavailable tools
  or registry access, and custom output at
  `/tmp/randseed-backend-package.tar.gz` can produce `UNVERIFIED`.

If your SDK revision lacks the CLI, follow the workflow checks in the
integration prompt. Verify startup in the declared runtime separately.
For Room games, use `randseed-room` with a separately started local server
when automatic local evidence is unavailable. Verify host behavior in an
authorized Preview. See
[fixed runtimes](./protocol/server-sdk-reference.md#supported-server-languages--fixed-runtimes)
and [Room preflight](./protocol/room-preflight.md).

For a minimal selected `cold-start` scenario, save a default export in
`test/randseed/cold-start.test.mjs`. Bind `createBalance` to your real
balance code and use synthetic storage from the guide's sample kit. Complete
each scenario within 15 seconds.

```js
import { createBalance } from "../../adapter.mjs";
import { revisionedRecord } from "../../kit.mjs";

export default async function coldStart({ assert }) {
  const game = createBalance(revisionedRecord(100));
  await game.hydrate();
  await game.hydrate();
  assert.equal(game.balance(), 100);
}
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
