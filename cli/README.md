# RandSeed CLI

Run deployment preflight from the root of a trusted game checkout after
committing the changes you want to verify. Verify the official CLI release.

```sh
npx --yes @randseed/cli@latest preflight --json
```

The first `npx` invocation can download and cache the CLI itself. The default
command builds committed `HEAD` in a temporary directory and runs applicable
installation, build, packaging, and opted-in local checks. Use Linux with
Node.js 22 or 24, Git, tar, and the game's tools. Check the game's Node.js
requirements and use the deployment workflow's Node.js version for build
parity. CLI `0.1.0` requires Node.js 24 for builds. Use a disposable
environment with no production credentials. Game code can access the
environment outside the temporary directory. If a prerequisite prevents the
full run, report the affected checks as `UNVERIFIED` and identify the blocker.

The v19 workflow profile checks browser membership transport for
full-stack Open Room, including implicit Open. The recognized v18 profile can
run the common build, scan and package checks, leaving deployment compatibility
`UNVERIFIED`. Missing or unsupported workflow evidence stays `UNVERIFIED`.
Verify the actual workflow and host. See the [allocation and browser build guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#choose-a-room-allocation-policy).

Both preflight modes report `SERVER_SDK_NPM_DEPRECATED` for confirmed direct
use of the retired npm registry distribution of `@randseed/server-sdk`.
This fails even without a quality plan. A selected npm lockfile can also
show that a Git declaration still resolves to the retired registry archive.
Follow the [Git installation guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/node/README.md#install-from-github)
to review the exact commit and install scripts before installing.
Keep the package name and imports, verify the updated lock with `npm ci`, and
rerun preflight on trusted committed `HEAD`.

When `room` is selected in `randseed.quality.json`, the staged Node.js Room
probe needs a trusted local runtime matching `backend.runtime`. Bare `node`
and `nodejs` select Node.js 22. Use an explicit supported runtime for 24.
The CLI uses its running interpreter if the major matches. Otherwise it checks
trusted `node22`, `node24`, or `node` in `/usr/bin` and `/usr/local/bin`.
Supply the runtime locally. The CLI does not download it. If the probe stays
`UNVERIFIED`, rerun with your trusted interpreter of the required major.

For a Node.js game opting into exact Lobby entry, a compatible CLI can check
`room` and `lobbyEntry` in a local fixture's `randseed.quality.json`. CLI
0.2.7 rejects `lobbyEntry`. Keep this capability out of release configuration
until the deployment workflow and hosted checks support it. Build preflight
checks the staged server's read-only `POST /authorizeLobbyEntry` with synthetic input and
initialized game state. Either boolean in the exact `allowed` result
passes this local contract check. A missing callback or a proven contract
failure fails it. Read-only mode or unavailable local execution leaves it
`UNVERIFIED`. Games that omit `lobbyEntry` make no additional request.
Verify game-specific authorization and the target host separately. See the
[local Lobby callback checks](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/room-preflight.md#verify-an-opted-in-lobby-callback).

Source findings can guide a Room connection review. Verify browser negotiation
and readiness separately on the target host using the
[Room connection guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#design-room-entry-and-readiness).
Optionally set numeric `targetObservationProtocol` to `2` (v2) or `1`
(legacy v1) in `randseed.quality.json` for a verified target. A confirmed
source conflict fails. Missing evidence stays unverified. Without a
declaration, missing, wrong or unresolved options remain unverified for a
recognized official `RoomClient`. Address the reported source fix and rerun
on trusted committed code.

Hosted browser games use SDK-managed Shell origin resolution and keep Room
and Archive requests under the current Play deployment path. Preflight
reports confirmed source violations as `FAIL` and unresolved source as
`UNVERIFIED`.
Apply the reported fix and verify the deployed browser separately.
See the [hosted origin checks](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#verify-hosted-browser-origins).

Verify your CLI supports the optional `randseed.gameplay.json`. Use the
[gameplay mode guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/gameplay.md)
to select a mode and supply evidence through the existing `clock` scenario.
Full preflight checks the declaration and can verify the
manifest and captured input with game-bound assertions. Missing gameplay
evidence stays unverified.

For a `guardV2` claim in `randseed.quality.json`, select the `room` capability
and the `clock` scenario. Full preflight uses the staged server's
`GET /manifest` to check numeric `guardedHumanActionsVersion: 2` and a valid
`guardedHumanActions` list. This check also applies without a gameplay
profile. Games using legacy tick admission can omit `guardV2`.

Update existing `guardV2` clock scenarios to call `guardV2.checkCase` for a
listed state-based action. Submit the original guard, action ID, matching terminal
receipt, and business state before and after each delivery. Cover 100, 500,
1000, and 1500 ms of controlled delay, a changed authoritative guard, and
duplicate delivery. Verify expiry on the delivery tick for a timed action.
Use one consistent optional `evidence.policy` to declare the action's
remaining validity in `validForMs` or allow valid no-effect application
with `idempotent: true`. A validity window of 100 ms or less also requires
immediate delivery. Explicit `validForMs: null` omits the expiry case.
Keep game-bound counted assertions. An earlier counted pass without the
required case observations now leaves the capability `UNVERIFIED`.
Read-only mode leaves both kinds of evidence `UNVERIFIED`. Confirmed
discrepancies fail preflight. Use the
[Guard v2 migration example](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#verify-guard-v2-in-clock)
and verify the target host separately.

For a daily claim or cooldown action, optionally select
`authoritativeClock` and `clock` in `randseed.quality.json`. The scenario
awaits `authoritativeClock.checkAction(policy, driver)` and uses counted
assertions against the game. The CLI probes for Room clock support through
the staged `room` manifest and tests one action with synthetic epoch times.
`ctx.serverTimeMs` takes precedence. Use an input or host fallback only
when its provenance and deterministic replay have been verified on the
target. The capability is independent of the `guardV2` evidence claim.
Missing evidence or unavailable host support leaves the check
`UNVERIFIED`. Contradictory evidence fails. Read-only mode can surface
advisories about clock selection in source. Reproduce them with local
fixtures and verify the deployed game separately.
See the [authoritative clock guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#verify-authoritative-clocks).

Preflight reports `UNVERIFIED` when source links a declared guarded intent to
a payload missing `data.action`, or a bounded pending-write wait to an
authoritative read of the same record. Existing scenarios can still pass.
Follow the reported file and line, reproduce the outcome against the game
with synthetic data, commit a fix, and rerun the same preflight command.

For data-dependent Room actions, preflight also looks for reads that can
outlive the caller's timeout without an observable recovery path. It reviews
selected scenarios for receipt, Guard, retry, and client evidence. A source
finding can keep the overall report `UNVERIFIED` while the scenario itself
passes. Exercise a late successful read with real game logic and a local
transport double. Verify bounded retries, current scope and revision, and a
matching terminal receipt for the actual action ID. Verify live service
behavior in an authorized Preview.
See the [Game Data recovery guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#verify-late-game-data-recovery).

With `--json`, use `findings` to review each issue and its priority and blocking
status. The zero-based `checkIndexes` and `fixIndexes` link to the original
`checks` and `fixes`. Use `repairSteps` and `verification` to plan the fix and
rerun. The verification criteria describe expected outcomes. Read the checks
to see what ran. Older CLI versions may report only `checks` and `fixes`.
Report target Preview evidence separately.

Exit code 0 covers the selected verified checks. Exit code 1 means a failed
check. Exit code 2 means required evidence is unavailable or arguments are
invalid. Verify the target host separately.

The CLI is optional for Node.js, Rust, and static games and leaves the game's
Server SDK dependencies in place. To test an unreleased change, use a reviewed
SDK checkout or its Git SDK local executable.
See the [deployment guide](https://github.com/RandSeedOrg/RandseedSDK#deployment-preflight)
for supported checks. Each packed artifact records its SDK commit in
`randseedSourceCommit`.

## Verify purchase fulfillment

Declared purchases and recognized production purchase code require the
`payments` scenario. Full preflight drives the production purchase and
`onCommand` handlers with local doubles and independently reads inventory.
`assets` still covers statistics. It cannot replace payment evidence.
Unbound or unsupported native-only handlers leave the check `UNVERIFIED`.
See the [payment evidence guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/payments.md)
for the JSON descriptor, seven evidence groups, and native Rust tests.

## Publish the CLI

The manual [npm publish workflow](https://github.com/RandSeedOrg/RandseedSDK/actions/workflows/npm-publish.yml)
releases only `@randseed/cli` to the public npm registry. Update the version
in `cli/package.json` through review before release. The private root
`@randseed/server-sdk` package is separate.

1. In **RandSeedOrg/RandseedSDK**, use **Settings → Environments → NPM Release**.
   Restrict deployments to the `main` branch and set required reviewers if
   available. Protect `main` as a separate repository safeguard.
2. The publish job uses `NPM_TOKEN` from **NPM Release**. Confirm the token
   has permission to create or publish `@randseed/cli`. Gamecreator's secrets
   do not transfer. The dispatch form has no token input, and verification
   runs without a token.
3. After the workflow is merged, open **Actions → npm publish → Run workflow**
   and select `main`. Use `npm_tag: latest` (default) or `npm_tag: beta`.
   Leave `publish` unchecked to build, test, and upload the verified tarball
   without publishing. The workflow binds the SDK source to the run's
   GitHub commit automatically.
4. To release, run the workflow with `publish` checked and the chosen tag.
   Review the version, source commit and SHA-256 in the verification job
   for that run before approving the environment. A separate dispatch can
   select a different commit. The publish job rechecks the same archive
   before using the token.

Use a new package version on every release. A local pack or successful
verification run does not put the package on the npm registry.
