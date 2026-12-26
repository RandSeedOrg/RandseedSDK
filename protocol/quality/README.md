# Game quality preflight

Run the deployment preflight from the game root. In an npm game with the
Git Server SDK installed, use its local executable. On a trusted checkout,
commit the integration changes when authorized and run on Linux with Node.js
22 or 24, Git, and tar. Preflight checks committed `HEAD` through the
applicable build and package checks, then runs selected local scenarios.

```sh
./node_modules/.bin/randseed preflight
```

Verify the registry package before using `npx --yes @randseed/cli@latest preflight`.
Static and non-Node games can use a separate temporary Git install or a
reviewed SDK checkout. Match the game's dependencies and the Node.js version
of the deployment workflow for build parity. Use this guide from the SDK
commit that supplied your CLI. CLI `0.1.0` requires Node.js 24 for builds.
For unreleased changes, use the reviewed candidate CLI from the game root,
such as
`node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight`.
Build the reviewed SDK first if you need compiled Room validators.
See [deployment prerequisites](../../README.md#deployment-preflight).

If Google AI Studio or another environment lacks Git, commit permission,
shell access, or compatible build tools, continue authorized implementation
where possible. Report full preflight as `UNVERIFIED` and name the blocker.
Run full preflight once those requirements are available in a trusted
checkout of the committed game. Use a CLI release that supports the selected
Node major.

## Migrate the retired npm Server SDK

Both preflight modes fail with `SERVER_SDK_NPM_DEPRECATED` when the game
directly selects the retired npm registry distribution of
`@randseed/server-sdk`, even without a quality plan. The check uses local
source evidence and takes place before dependency installation. If the game
already declares the official Git SDK and the selected npm lockfile still
resolves the retired registry archive, the finding points to that entry.

Use the [Git installation guide](../../node/README.md#install-from-github)
to review the official commit, scripts, and dependencies before installing.
Keep `@randseed/server-sdk` imports. Verify that `package.json` declares the
official Git source and the lock resolves the same reviewed full commit.
Run `npm ci`, commit the change, and rerun full preflight.

## Verify purchase fulfillment

Select the `payments` scenario for the `purchases` capability.
A recognized production SDK purchase call also requires evidence when
there is no quality plan. A plan that still selects `assets` for purchases
is readable, and its payment coverage remains `UNVERIFIED`. `assets` still
covers statistics. Follow the [payment evidence guide](./payments.md) to bind
the actual handlers and run seven offline checks in full preflight.

## Check the deployment workflow profile

The v19 profile supports full-stack Open Room. The recognized v18 profile uses legacy
allocation and lower browser artifact size and count
limits. Common build, final browser and package checks can still run under
v18, with deployment compatibility `UNVERIFIED`. Local preflight also scans
`.cjs` and keeps the 16 MiB per-file scan ceiling for these profiles.

Missing, unsupported or conflicting workflow evidence stays `UNVERIFIED`.
Use the current template from Creator when you need the newer rules and
verify the exact target separately. A header identifies local check rules.

## Choose a Room allocation policy

Prefer Open Room for new full-stack games on workflows that support it and
preserve any requested policy and legacy behavior.
Merge `{"room":{"allocationPolicy":"open"}}` into your existing
`randseed.fullstack.json` to make the default explicit. Workflow v19 uses
`open` when the field or `room` object is omitted. The object accepts only
the optional `allocationPolicy` field, with the lowercase value `open` or
`matchmaking`. Internal names such as `single_room`, nulls, and other values
are invalid. Static games without a full-stack config need no setting.

`matchmaking` uses ordinary assignment for separate tables or sessions.
Set the startup threshold with `minPlayers` and the seat limit with
`maxPlayers`. A Room game that can start solo uses `minPlayers: 1`. A fixed
roster uses equal values. Private Preview controls release access. Configure
recipient-specific player views separately where needed.

If gameplay requires a new room after `maxPlayers`, test `maxPlayers + 1`
independent synthetic identities through automatic Match in authorized
Preview on the target release. Confirm a different Room ID for the extra
player and the original Room ID when a seated player reconnects. Record the
target version and outcomes. Gamecreator dev at `bc38b450` and the reviewed
v1.3 candidate reject extra Open Room admission at capacity. Ordinary
matchmaking and older deployments without a recorded policy can allocate
another room. A confirmed conflict leaves the overflow requirement unmet.
Record `UNVERIFIED` when target evidence is unavailable.

### Verify Open Room browser packaging

Use a target-compatible `@randseed/game-sdk` and its official `RoomClient` in
the browser build. The final root `index.html` must directly reference a
built local entry through `script[type=module][src]`. The transport must be
in a directly referenced entry or local `rel="modulepreload"` module. A
module loaded only through a later import may be outside the checked set.

Run build preflight on trusted committed source. For
`ROOM_MEMBERSHIP_TRANSPORT_REQUIRED`, verify the resolved SDK and final browser
HTML and chunks, fix the entry or preload wiring, then rebuild. Keep the
chosen allocation policy. Read-only mode and older CLI releases may lack
this artifact evidence. The v19 blocked browser-reference scan still applies.

Separately verify startup, admission, and reconnect in authorized Preview.
Configure `observationProtocol: 2` on `RoomClient` when required by the target
Play Worker. Verify Guard v2 or persistence when the game uses or promises it.

## Design Room entry and readiness

Choose when to admit a player separately from the deployment allocation
policy. An explicitly shared online lobby can call `RoomClient.connect()`
once after authorized entry. A game with player-selected duels or tables
should connect when the player chooses to join. In either case, `warm()`
can prepare a container without joining a player or starting gameplay.
Match may wait for the game's `minPlayers` and container startup.

A room ID, a ready warm receipt, or an open socket leaves actions disabled.
Wait for connected status and the first authoritative snapshot from the
current authorized connection. Handle status and snapshot in either order.
Disable input during reconnect and wait for fresh state. On leave, access
denial or session replacement, clear pending UI and the old roster,
unsubscribe and disconnect. Ignore stale callbacks. A valid terminal frame
may still render with actions disabled. Draw the online count from the
current connected roster. Show unavailable or reconnecting until it arrives
and zero only for a confirmed empty roster. Exclude placeholders and assigned seats.

On a verified Observation v2 target, pin a compatible browser SDK and put
numeric `observationProtocol: 2` in the real `new RoomClient({...})` options.
Place it after any option spread that could override it. A v2-only Play
Worker returns `409 ROOM_SDK_UPGRADE_REQUIRED` before allocation when the
browser omits v2. A v1 host can return the same code when the client lacks
first-observation ACK support. On a verified v1 host, use a compatible SDK
and omit the option. Use the message and target version to diagnose the
failure. After correcting the project, rebuild, review the preflight result
and verify the actual served browser bundle through the authorized release
workflow. Leave protocol headers, ACKs and negotiation to the SDK. Observation
negotiation is independent of allocation policy, Open Room browser membership
packaging, and Guard v2 action validation.

### Resolve unverified Room Observation evidence

Once you have verified the target Play Worker's protocol, you can record it
in the top-level `targetObservationProtocol` field in the game root's
`randseed.quality.json`. Use the JSON number `2` or `1`.

- For v2, use `{"version":1,"targetObservationProtocol":2}`. Set numeric
  `observationProtocol: 2` in the actual `new RoomClient({...})` options
  after any spread that could override it.
- For a verified legacy v1 host with first-observation ACK support, use
  `{"version":1,"targetObservationProtocol":1}`. Omit the
  `observationProtocol` constructor option entirely.

Keep the declaration tied to the verified host while correcting the game.
The declaration selects the local check. The browser uses its own constructor options.
Add the field to your existing version 1 gameplay plan if you already have
one. A file with only `version` and the field above checks the constructor
without running gameplay scenarios. Local gameplay remains unverified.

Both build and read-only mode report declared target evidence. Open Room
and Matchmaking use the same check.

| Code | Meaning |
| --- | --- |
| `ROOM_OBSERVATION_TARGET_MATCH` | `PASS` for the inspected local constructor options. Exit 0 requires the other selected checks to pass. |
| `ROOM_OBSERVATION_TARGET_MISMATCH` | `FAIL` and exit 1 for a proven conflict, such as omitting the option for a v2 target or setting `2` for a legacy v1 target. A proven conflict takes precedence over uncertain sources. |
| `ROOM_OBSERVATION_TARGET_UNVERIFIED` | `UNVERIFIED` and exit 2 if no check fails. The scan could not find an official constructor or prove its effective options. |

Without a declaration, preflight still reports
`ROOM_OBSERVATION_TARGET_UNVERIFIED` when it recognizes an official
`RoomClient` and cannot establish an effective numeric `2`. CLI `0.1.0`
lacks this check. Use the reviewed candidate described above until release.

Follow the `SOURCE_ROOM_OBSERVATION_REVIEW` fix. Inspect the reported file
and constructor line when available. Correct the option on the actual
client or resolve how dynamic options reach it. Commit the fix and rerun
the same preflight. Use authorized Preview to verify the served bundle,
Play version, Match, first authoritative snapshot and readiness after reconnect.

## Display public Room profiles

When showing players, prefer platform names and avatars from the official
browser SDK's `RoomClient` roster after authorized Room admission.
For the current player, match `RoomClient.allocation?.playerId` to
`RoomPlayer.playerId`. Read the roster through `getPlayers()` or the snapshot,
and handle updates with `onPlayersChanged()` or subsequent snapshots. Reconcile
the current allocation and roster in either arrival order. Clear profile
display on disconnect, denial, or a session or Room change, and ignore
late updates from the previous session.

Show `displayName` and `avatarUrl` when provided. Guests can have a public
alias without an avatar. Use a neutral name, initials or a generic avatar
for missing fields or image errors. `getPlayers()` can throw
`CAPABILITY_UNAVAILABLE` when the roster is unavailable. `isGameCreator` is a public
badge hint. Authorize protected features on the server. Keep game nicknames,
Elo and game progress separate from platform profile fields. The game Shell
bridge has no current-account profile API before Room admission. Use a safe
placeholder in pre-Room screens and avoid the retired `player.getProfile`.

In authorized Preview, verify the mapped profile, missing name and avatar,
Guest access if supported, denied access, reconnect and session changes.
Include a late roster update from an older Room in the test. Record the
outcomes without logging names, avatar URLs, player IDs or credentials.

## Resolve required source evidence

Both preflight modes report required `UNVERIFIED` findings for strongly
linked JS/TS patterns, including in existing games without a gameplay
profile or quality plan. These checks inspect source. They can block
acceptance even when selected game tests pass. Inspect the reported file and
line, correct the game code, exercise the relevant failure and recovery in a
game-bound scenario, commit, and rerun the same preflight.

- `ROOM_GUARDED_ACTION_UNVERIFIED` identifies a guarded Room send missing
  `data.action`. Supply the declared action name and retain the original
  game-owned `type` and guard. Exercise accepted and rejected input in
  [`clock`](../gameplay.md#check-the-game-you-will-ship).
- A bounded pending-write wait can leave the write unresolved before a read
  is trusted. Keep wallet-dependent actions gated until the write completes
  and a fresh authoritative read verifies current state. Discard responses
  older than the known revision. Cover this in
  [`cold-start`](#verify-wallet-recovery-against-game-code).

### Verify hosted browser origins

- `SOURCE_SHELL_ORIGIN_OVERRIDE` fails confirmed game-owned Shell origin overrides. Use the [managed Shell setup](../game-integration/SKILL.md#use-the-managed-shell-origin).
- `SOURCE_PLAY_BASE_URL_MISMATCH` fails a confirmed foreign Room or Archive origin. Use the default `./` or a same-origin base that preserves the game deployment path.
- `SOURCE_SHELL_ORIGIN_UNVERIFIED` and `SOURCE_PLAY_BASE_URL_UNVERIFIED` identify source expressions that need review before the origin behavior can be verified.

The CLI reports source findings separately from target-host evidence.

Apply the fix at the reported source location and rerun preflight. Separately
verify the Shell connection and Play requests in the authorized deployment.

### Verify Room actions, result participants, and history

Use one [gameplay profile](../gameplay.md#declare-the-mode-once) for selected
state-based and strict-tick actions. Trace the actual human and Agent dispatch
to the authoritative server handler and classify the remaining routes. A
Room readiness call, a read-only query, and an internal bot action have
separate contracts. Check a captured input and its matching receipt, test
stale state and deadline races, and assert rejected actions have no effects.
HTTP 202 confirms queuing. Mark dynamic or unresolved dispatch coverage
`UNVERIFIED`.

| Diagnostic | Verify against game code |
| --- | --- |
| `SOURCE_ROOM_ACTION_COVERAGE` | Review the reported dispatch and authoritative handler. Explicitly select state-based or strict-tick behavior, then cover receipt and effect outcomes in `clock` or `multi-room`. |
| `SOURCE_ROOM_RESULT_ROSTER` | Verify the terminal result against the match's assigned players, including a human-versus-bot fixture if supported. Keep synthetic opponents in game state or the match summary. |
| `QUALITY_ROOM_RESULT_ROSTER_MISMATCH` | A local callback emitted a Result Unit for a different match or an unassigned player. Verify terminal `/tick` and `/isGameOver` output. A disconnected assigned player can still appear in its match's result. |
| `SOURCE_ROOM_HISTORY_READBACK` | Verify the authorized history read after a confirmed terminal result. Report read failures separately from a successful empty history. |

For a game that offers history, use game-bound assertions to follow a
committed terminal result to the same match in the actual history read path.
Refresh or restart and verify the correct player still reads the record.
Simulate delayed availability, a read error, and a successful empty history.
Show pending or failed reads as such and keep retries bounded. A receipt,
Result Unit, or local write alone does not verify Archive delivery.
Verify that delivery and any promised cross-release history separately in
authorized Preview. Report redacted evidence and leave missing evidence
`UNVERIFIED`. Source inspection cannot prove every route or behavior.

## Review source warnings

Advisory warnings suggest follow-up and leave the exit status unchanged on
their own. The source scan uses bounded heuristics and skips common
dependency, generated, and test paths. The final v19 artifact scan verifies
the deployment rule for blocked browser references, including bundled code.

| Warning code | Review and follow-up |
| --- | --- |
| `SOURCE_SHELL_ESCAPE` | Review direct window access and use the supported browser SDK host connection. Rebuild and validate the final assets. |
| `SOURCE_ROOM_WALL_CLOCK` | Review wall-clock reads affecting replayable Room decisions. Use authoritative callback time where supported, such as `ctx.serverTimeMs` in compatible Guard v2 ticks. |
| `SOURCE_ROOM_CLOCK_AUTHORITY_REVIEW` | Review reported eligibility logic and timestamp precedence. This advisory covers recognized source patterns. Use [game-bound clock evidence](#verify-authoritative-clocks) to verify the decision. |
| `SOURCE_ROOM_AWAIT_IO` | Review awaited network or game data operations in Room callbacks, including supported TypeScript signatures and bounded helper chains. Keep slow I/O off callback paths and test revision checks and idempotent recovery. |
| `SOURCE_ROOM_CLOCK_REVIEW` | When code mixes host samples with elapsed time, check for duplicate time deductions after a missing sample and refresh visible clock projections after ordinary ticks. |
| `SOURCE_ROOM_SETTLEMENT_REVIEW` | When a final tick queues settlement, confirm the work survives restart without a later tick. Retry a failed write and verify each result and score effect applies once. |
| `SOURCE_ROOM_READ_BUDGET_REVIEW` | A pending-write wait and authoritative read consume the same deadline. Verify an exhausted read, stale data while pending, and recovery after a write acknowledgment and fresh read. |
| `SOURCE_ROOM_RECONNECT_REVIEW` | When separate connection and snapshot callbacks drive readiness, verify both arrival orders, rejection of stale callbacks, and terminal rendering while input stays locked. |
| `SOURCE_ROOM_OBSERVATION_REVIEW` | The constructor option conflicts with the declared target or remains uncertain. Without a declaration, missing or unresolved numeric `2` evidence also needs review. Follow [the observation evidence check](#resolve-unverified-room-observation-evidence). |
| `SOURCE_ROOM_CONNECTION_REVIEW` | Review whether the intended entry reaches `connect()`, keeps input disabled until connected with a fresh snapshot, and cleans up the old client. A source finding cannot determine the game's desired admission policy. |
| `SOURCE_ROOM_ONLINE_REVIEW` | Check that the displayed online roster and count come from the current Room. Keep locally synthesized rows, profile placeholders and assigned seats out of the count. |
| `SOURCE_ROOM_PROFILE_REVIEW` | Review how a Room game reads and displays public roster fields. Remove direct SDK requests to the retired `player.getProfile` in any game. Use a safe fallback outside Rooms. Source warnings leave live UI evidence unverified. See [profile verification](#display-public-room-profiles). |
| `QUALITY_ROOM_REVIEW` | A configured backend has no local quality plan. Select applicable scenarios and bind them to the actual game. The warning leaves the deployment exit status unchanged. |
| `SOURCE_FILE_LENGTH` | Review whether a source file over 500 lines mixes responsibilities that can be extracted. |
| `NPM_ROOT_LOCK_DRIFT` | Compare direct declarations with the root record in the selected npm v2 or v3 lockfile. Refresh the lock in a clean copy using CI's Node.js and npm versions and verify with `npm ci`. |
| `SDK_PIN_REQUIRED`, `SDK_LOCK_PIN_MISMATCH` | Check an exact published browser release, or an official Node Git dependency on the default branch, `main`, or a full commit. Match the npm root declaration and resolved entry. For Rust, compare the official SDK declaration with the Git source and resolved revision in Cargo.lock. |
| `SDK_PIN_EVIDENCE_UNAVAILABLE` | Review missing or unsupported npm or Cargo lock evidence manually. For Rust, verify the selected dependency and run a locked Cargo build in a trusted checkout. |

Warnings include a path and, when available, a source line or manifest field.
An offline lock check cannot resolve transitive dependencies or confirm a
release's availability, compatibility, or inclusion in an artifact.
Source review warnings identify code to inspect. Their absence provides no
behavior evidence. Use fault injection against the game's implementation
to verify each relevant behavior.

## Verify a gameplay profile

If your Room game declares `randseed.gameplay.json`, follow the
[gameplay mode guide](../gameplay.md) and select the existing `clock` scenario.
Read-only preflight reviews the declaration and source. Its gameplay evidence
remains unverified until the selected scenario executes on trusted committed
code.

Pass the complete actual Room manifest to `gameplay.checkManifest`. Capture
the browser's actual sent data and use `gameplay.checkAction` for each named
action in both hybrid lists, every state-based action, or at least one
real-time action when no list is needed. Pass the reducer's dispatched name
and the authoritative expected guard where applicable. Pair these checks with
game-bound counted assertions. Test deliberate rejections using the game
itself, since a rejected evidence call latches a failure.

Check target host support, the served bundle, and receipts in authorized
Preview. Leave local evidence unverified when no applicable test ran.

## Select local scenarios

Review opponents, storage, payment, and other external dependencies in your
tests. Use synthetic players, data, and local fakes. Use a disposable
environment free of production credentials. The temporary export and reduced
child environment leave game code running with your local permissions.
Commit and execute only a trusted revision.

Create `randseed.quality.json` in the game root. This example selects two
scenarios for a game with persistence.

```json
{
  "version": 1,
  "capabilities": ["persistence"],
  "scenarios": ["cold-start", "version-build"]
}
```

- `version` must be `1`. Use a regular JSON file of at most 16 KiB.
- `targetObservationProtocol` is optional. Follow the
  [target declaration guide](#resolve-unverified-room-observation-evidence).
- `capabilities` is a unique list of applicable names. Use `[]` for none.
- `scenarios` is a nonempty unique list of scenario IDs from the table below.
  Every selected scenario is required. Use regular files and directories at
  `test/randseed/<id>.test.mjs`. The payment descriptor is limited to 64 KiB.
  Other scenario files are limited to 1 MiB.
- `room` is optional and requires the `room` capability. Only `players` and
  `options` are accepted. `players` defaults to `["seat-a", "seat-b"]` and
  accepts 1 to 64 unique synthetic IDs of 1 to 64 ASCII letters, digits,
  underscores, or hyphens. `options` is a JSON object and defaults to `{}`.
- The plan accepts only the keys above and selects fixed paths.

| Capability | Evidence required when declared |
| --- | --- |
| `room` | Run the existing Room integration checker against the verified standard package's staged Node entrypoint on an ephemeral loopback port. Use compiled validators. The generic Node runtime uses the active Node version. An explicit runtime needs the matching Node major for the probe. A mismatch leaves this evidence `UNVERIFIED`. Start Rust servers separately for local Room checks. |
| `sdk` | Verify each declared browser and Node SDK with the selected npm v2 or v3 lockfile, and verify supported Rust SDK declarations against Cargo.lock. Missing or unsupported evidence stays `UNVERIFIED`. |
| `persistence` | Select `cold-start` or `multi-room` and assert the promised game behavior. |
| `guardV2` | Select `room` and `clock`. Check numeric version `2` and a valid guarded action list on the staged server. Submit the game-bound case matrix from `clock`. |
| `authoritativeClock` | Select `clock` and verify one calendar or cooldown action. Select `room` to stage the server and observe support for the default Room time source. An independently verified, replayable fallback can supply alternate local evidence. |
| `purchases` | Select `payments` and bind the [production payment evidence](./payments.md). |
| `statistics` | Select `assets` and verify the game-owned statistics behavior. |

Missing selections report `QUALITY_COVERAGE_MISSING`. A passing scenario
covers only what its assertions exercise. Capability labels do not establish
coverage or verify the target host. Use the [Room preflight](../room-preflight.md)
for an independently started server when automatic probing is unavailable.
Verify the actual startup environment and host separately.

The Rust check supports a direct official Git dependency in root Cargo.toml
and explicit inheritance in a simple virtual workspace. List up to 32
unique member directories by safe relative path, with no globs, excludes,
symlinks or root package. Declare the SDK in workspace.dependencies and
have a listed member inherit it with `workspace = true` in its dependencies.
The check supports Cargo.lock formats 3 and 4, expects one Rust SDK entry,
and compares its source, declared Git ref and full resolved SHA. Path or
registry dependencies, aliases, overrides and complex workspaces require
manual evidence. A passing offline check does not execute Cargo, determine
remote branch head, or verify the packaged Rust executable.

## Bind tests to the game

Use the [six scenario modules](./test/randseed) as examples. Each imports a
synthetic game from `../../adapter.mjs`. When adopting a module, bind its
calls to your game's actual implementation and inject doubles for external
services. The [test kit](./kit.mjs) provides a deferred result, a revisioned
record, and paginated data with a synthetic cursor. The kit helpers can
support tests of actual game logic. Prefer separate frontend output so the
static export does not copy test inputs and modules into the browser bundle.

### Verify Guard v2 in `clock`

When upgrading a plan that selects `guardV2`, select `room` and keep `clock`
in `scenarios`. Build on trusted committed code with a supported Node Room
runtime. The CLI reads `GET /manifest` from the staged server and requires
`guardedHumanActionsVersion: 2` and 1–64 unique action names. Use 1–64
lowercase ASCII letters, digits, or underscores per name. This check also
runs without `randseed.gameplay.json`. Games using legacy tick admission can
omit `guardV2` and retain their versionless action lists. The CLI can report
an advisory review when it observes a legacy list.

The runner supplies `guardV2.checkCase(kind, evidence)` to the selected
`clock` scenario. Submit the applicable cases below for one representative
state-based action from the served list. For a hybrid game, use a state-based
action for this matrix. Pure real-time games can omit `guardV2`. A selected
gameplay profile still has its own action coverage checks.

Each observation contains the actual sent JSON `data`, including
`data.action` and `data.actionGuard`. Include the `originalGuard` captured
with the player's intent, the dispatched `actionId`, and a matching terminal
`receipt` with `actionId` and `status`. The sent guard must equal the original
guard. Use nonempty, independent JSON object snapshots in `before` and `after` to
compare authoritative business effects, such as balances and items granted.
Exclude ambient tick counters and unrelated updates from these snapshots.

Use the same optional `evidence.policy` on every observation for the
selected action. The CLI checks this game-supplied declaration for
consistency.

| Policy field | Values and defaults |
| --- | --- |
| `validForMs` | A positive safe integer gives remaining validity at capture. Delivery before that many milliseconds must apply when the state still matches. Delivery at or after that many milliseconds must reject without additional effects. A window of at most `100` ms also requires a `0` ms applied case. Omission expects all four standard delays to apply and a separate expiry case. Explicit `null` means no deadline. All four delays must apply and an expiry case is inapplicable. |
| `idempotent` | Use `true` for actions that may apply successfully without changing the observed business state. It still requires a matching `applied` receipt. Omission defaults to `false` and requires a change when the action applies. Either value requires rejections and duplicate deliveries to add no effects. |

An unknown policy field, invalid field value, or conflicting policy fails the
evidence check. An expiry observation with `validForMs: null` also fails.
For a window of `800` ms, report applied receipts at `100` and `500` ms and
rejected receipts at `1000` and `1500` ms. Also verify rejection on the
exact expiry tick. An idempotent action such as selecting the already active
setting may apply with identical projections and its own matching receipt.

| Case | Required observation |
| --- | --- |
| `delayed` | Give `delayMs` for each of 100, 500, 1000, and 1500, plus 0 for a window of at most 100 ms. Inject only the timing change. Match the receipt and business effects to the applicable policy. For a timed rejection, use a no-input control at the same simulated time to establish the baseline for `before`. |
| `stale` | Set `currentGuard` to the changed authoritative guard observed before processing. Deliver the original intent. Its receipt is `rejected` and its business effects stay unchanged. |
| `expired` | When the action has a deadline, deliver on the tick when it expires. Give the same nonnegative safe integer clock value in `deadlineMs` and `processedAtMs`. Compare the projection after expiry without input against the projection after expiry with input, starting both runs from the same state. Require a `rejected` receipt and no additional effects. |
| `duplicate` | Redeliver one of the applied delayed submissions with the same action ID, original guard, and complete JSON input. The projection before replay equals the original projection after application. Require a terminal receipt and no additional effects. |

Give each delayed, stale, and expired submission a distinct action ID.
Keep the same action name across all observations. Drive delays and expiry
by advancing a controlled clock. Capture inputs through your real dispatch path and
receipts and effects from your authoritative handler. Also exercise missing
and incorrect guards separately. Assert rejection by the same action ID and
verify no side effects. Keep those additional negative tests in the scenario
alongside the matrix.

Copy this example into `test/randseed/clock.test.mjs`. Implement
`runGuardCase(kind, options)` in `./bind-guard-driver.mjs` using your actual
game and synthetic inputs on a local transport. Return the observation fields
above. Export `policy` from the driver when the action needs a validity or
idempotence declaration. For `duplicate`, use `options.replay` to resend
the previously applied input unchanged in the fixture that applied it.
For each delayed case, derive `expectedAfter` independently from your game
rules and fixture. For a timed rejection, advance the no-input control from
the same state and use its projection as `expectedAfter`.

<!-- guard-v2-clock-example -->
```js
import * as driver from "./bind-guard-driver.mjs";

export default async function clock({ assert, guardV2 }) {
  const { policy, runGuardCase } = driver;
  const windowMs = policy?.validForMs;
  const delays = [100, 500, 1000, 1500];
  if (typeof windowMs === "number" && windowMs <= 100) delays.unshift(0);

  let firstApplied;
  for (const delayMs of delays) {
    const observed = await runGuardCase("delayed", { delayMs });
    if (guardV2.checkCase("delayed", { ...observed, policy })) {
      assert.deepEqual(observed.after, observed.expectedAfter);
      if (observed.receipt.status === "applied") firstApplied ??= observed;
    }
  }
  const rejectionCases = windowMs === null ? ["stale"] : ["stale", "expired"];
  for (const kind of rejectionCases) {
    const observed = await runGuardCase(kind, {});
    if (guardV2.checkCase(kind, { ...observed, policy })) {
      assert.equal(observed.receipt.status, "rejected");
    }
  }
  if (firstApplied) {
    const observed = await runGuardCase("duplicate", { replay: firstApplied });
    if (guardV2.checkCase("duplicate", { ...observed, policy })) {
      assert.deepEqual(observed.after, firstApplied.after);
    }
  }
}
```

The callback returns `true` when it records the observation and `false`
when evidence is incomplete or inconsistent. Use counted assertions on
the game behavior, as shown above.

Preflight reports manifest and clock evidence separately. Missing or
unavailable evidence yields `UNVERIFIED`, including in read-only mode. An
observed mismatch yields `FAIL`. A generic counted pass or the supplied
sample adapter leaves the Guard v2 evidence incomplete. The CLI checks the
staged manifest directly and validates consistency of the observations that
the game-bound scenario supplies. These observations cover the selected
action under controlled conditions. Verify the rest of your game and host
behavior in authorized Preview separately.

### Verify authoritative clocks

Use `authoritativeClock` for a server decision tied to calendar or cooldown
time, such as a daily reward. Choose the rule for your game. A daily reward
may reset each midnight in UTC or in a time zone chosen by the service
or account. A rolling 24-hour cooldown instead starts at the last
successful grant. Derive calendar boundaries with the chosen time zone,
including daylight saving transitions where applicable.

Base eligibility on a trusted Unix epoch sample in milliseconds. Room
`elapsedSeconds` is the logical simulation clock. Use `ctx.serverTimeMs`
whenever the host supplies it, including when other timestamps disagree.
Allow `input.timestamp` or another host epoch source only when you have
verified that the target host produces the value and replays the same
recorded sample. If no trusted sample is available, reject without granting.
Keep the client request to the action intent, its ID, and its original
Guard when required. Browser date, time, and time zone fields in the
scenario are untrusted test perturbations.

Commit the grant and next eligibility together using your game's existing
durable storage. Reconcile duplicate deliveries by action ID. If the UI
shows a countdown, expose server time and next eligibility through the
game's own response or projection. Animate remaining time from the last
server sample with a monotonic offset such as `performance.now()`.
Refresh the authoritative sample and next eligibility after resume or
reconnect.

Select `authoritativeClock` in `capabilities` and `clock` in `scenarios`.
For Room time, also select `room` and use the staged Node probe on trusted
committed code. On the current RandSeed Room path, the CLI observes the
staged server's Guard v2 manifest as a prerequisite for host time. Selecting
the separate `guardV2` capability is optional. If you select both, exercise
both callbacks in the same clock scenario. Verify the target host separately.

#### Policy and observations

Await `authoritativeClock.checkAction(policy, driver)` once for one
representative action. Choose a fixed, positive epoch `firstAtMs` for
the first eligible grant. The fixture should use the game's real handler
and a controlled local clock. Select the action's policy independently of
what the observed handler did.

| Policy field | Requirement |
| --- | --- |
| `action`, `firstAtMs`, `countdown` | Supply the protocol action name, first grant time in epoch milliseconds, and a boolean for whether the game displays a countdown. |
| `mode: "calendar"` | Supply `boundaryMs` and `nextBoundaryMs` as the next two absolute reset times. Keep `firstAtMs < boundaryMs < nextBoundaryMs`. |
| `mode: "cooldown"` | Supply positive integer `cooldownMs`. The CLI adds it to the time of each successful grant to derive the next boundary. |
| `fallback` | Omit to require Room time. For `"input"` or `"host"`, set both `hostVerified: true` and `replayable: true` after independently verifying the named source. Complete the isolated replay below. |

Use safe integers for all timestamps and durations. The CLI drives the
steps in sequence. Each `step` includes `kind`, `action`, `actionId`, and
the simulated client fields. Optional `serverTimeMs`, `inputTimestamp`,
and `hostTimeMs` are the supplied samples. An omitted field means the
source is unavailable for that step. Keep the active fixture across steps.

| Step `kind` | Test input and required behavior |
| --- | --- |
| `missing` | Deliver without any trusted time. Reject without effects. |
| `untrusted` | Deliver with only an input timestamp. Reject without effects when the input fallback is not selected. |
| `first` | Apply once at `firstAtMs` and set eligibility to the first boundary. The CLI sends conflicting input time for the default Room source or supplies only the selected fallback. |
| `replay` | For a fallback only, restore a copy of the first grant's prestate. Replay its original ID and recorded time, confirm `replayed: true`, and reproduce the same result without changing the active fixture. |
| `repeat`, `client-shift` | Repeat at the first grant time. On `client-shift` the browser time, date, and time zone also change. Reject both requests and preserve eligibility and effects. |
| `restored` | Restart the fixture from durable state. At the same authoritative time, reject and report `restored: true` with no effects. |
| `before`, `boundary` | Use Room time 1 ms before the boundary and exactly at it, respectively. Reject the former and apply the latter once. The CLI supplies conflicting input time and conflicting host fallback time when selected. |

Return the actual `action`, terminal `receipt: { actionId, status }`,
`usedTimeMs`, and `nextEligibleAtMs` observed from the game. When no trusted
sample was available and the action was rejected, return `null` for both
times. Use nonempty independent JSON object snapshots for `before` and
`after`. Include grants and eligibility fields. Omit unrelated counters
and clocks from these projections. Report `countdownMs` on every timed
step if the policy enables it. The expected countdown is
`nextEligibleAtMs - usedTimeMs`.

#### Example

For a reward that resets at midnight in Japan, a synthetic policy can use
`action: "claim_daily"`, `mode: "calendar"`, and `countdown: true`. Set
`firstAtMs` to `Date.UTC(2031, 5, 12, 14, 30)` and the two boundary times
to `Date.UTC(2031, 5, 12, 15)` and `Date.UTC(2031, 5, 13, 15)`.
Those dates model the fixture's expected local resets independently of
the game's output.

Copy this scenario into `test/randseed/clock.test.mjs` and export `policy`
and `runClockStep(step)` from `./bind-clock-driver.mjs`. The driver captures
the game's observations and returns `expectedAfter` calculated from the
fixture's independent business expectations.

<!-- authoritative-clock-example -->
```js
import { policy, runClockStep } from "./bind-clock-driver.mjs";

export default async function clock({ assert, authoritativeClock }) {
  const outcomes = [];
  const complete = await authoritativeClock.checkAction(policy, async step => {
    const evidence = await runClockStep(step);
    if (evidence?.expectedAfter === undefined) return;
    const { expectedAfter, ...observed } = evidence;
    outcomes.push({ after: observed.after, expectedAfter });
    return observed;
  });
  if (complete) {
    for (const { after, expectedAfter } of outcomes) {
      assert.deepEqual(after, expectedAfter);
    }
  }
}
```

Missing observations remain `UNVERIFIED`. The callback records conflicting
evidence as `FAIL` even when the scenario ignores its return value. A
passing scenario checks the selected local path. Establish actual clock
provenance, restart behavior, and persistence on the target separately.
Use static findings to identify code to review and reproduce.

### Verify wallet recovery against game code

Use the optional [wallet recovery helper](./wallet-recovery.mjs) for games
whose seat, reward, or spend operations require a verified durable balance.
Show cached balance only as display information. Keep the server's wallet
gate active during failed or stale reads, and keep unrelated operations on
their existing paths. HTTP 202 leaves the operation pending. Ignore receipts
for unrelated IDs and confirm only a matching applied receipt. Reconcile an
unknown outcome with the original operation identity without replay. After
definitive rejection and a fresh verified read, a player can choose a new
valid intent with a new ID.

Select `cold-start` with the `persistence` capability in
`randseed.quality.json`. Copy `wallet-recovery.mjs` into
`test/randseed/support/` and call it from `test/randseed/cold-start.test.mjs`.
Implement `createWalletDriver` beside the test, bound to your game's actual
wallet logic with local storage doubles and synthetic records.

```js
import { verifyWalletRecovery } from "./support/wallet-recovery.mjs";
import { createWalletDriver } from "./bind-wallet-driver.mjs";

export default context => verifyWalletRecovery(context, createWalletDriver());
```

The driver exposes `run(step)` and a synchronous `observe()`. Support
`refresh` with outcomes `unavailable`, `stale`, `budget-exhausted`, and
`fresh`, as well as `hold-write` and `acknowledge-write` to control storage.
Bind `claim` with its `requestId` to the real wallet-dependent handler, such
as a seat action. Exercise authoritative rejection even if the UI disables
the action. Return its `rejected` or `applied` status. Use `unrelated` to
exercise an independently valid action. `observe()` reads the actual
`verified`, `claimAttempts`, `appliedClaims` and `unrelatedEffects`. In the
same scenario, use a local transport double to delay the pending action's
receipt and deliver an unrelated receipt. Check that pending remains set,
rejection changes no balance, and recovery sends only the new explicit intent.
The [clock example](../gameplay.md#check-the-game-you-will-ship) shows the receipt assertions.

Bind `reset-adjustments` with the synthetic starting `balance`, `adjust`
with its signed integer `delta`, and `flush` to the write queue. Observe
`writeLane`, `durableBalance`, and `persistedAdjustments` as nonzero net
balance changes. A revision-only write does not count as a balance change.
Verify a net-zero batch releases the lane and the next nonzero batch applies
once. Commit, run `randseed preflight`, and check a deliberate stale-read or
stuck-write failure before restoring the passing fixture.

### Verify late Game Data recovery

Use these checks when a Room action depends on current Game Data, such as an
authoritative balance for seating, rewards or spending. A short callback
budget can expire while the storage operation is still active. Keep one
owner for each in-flight read, scoped to game, environment, Room, subject
and record key. Bound retries and retain the request until it completes or
its cancellation is confirmed. Accept a completion only for its current
scope and revision. While data is unverified, keep dependent effects gated
and let unrelated work continue. Recovery restores the current Guard for
a new explicit intent.

Both CLI modes can locate recovery and test-evidence gaps. A counted pass
can coexist with a required source finding. Locate the source or scenario in
the reported file and exercise the repaired path with synthetic data.

| Finding | Evidence to add |
| --- | --- |
| `SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED` or `SOURCE_ROOM_DATA_RECOVERY_REVIEW` | Trace a late read across the callback deadline and normal retry. Verify current scope and revision, bounded concurrent reads and preserved unrelated progress. The review code is advisory. |
| `SOURCE_ROOM_SCENARIO_RECEIPT_UNVERIFIED` | Observe the dispatched action ID. An HTTP 202, missing receipt, or unrelated ID leaves confirmation pending. Observe a matching applied or rejected receipt and the resulting effects. |
| `SOURCE_ROOM_SCENARIO_GUARD_UNVERIFIED` | Send the current authoritative Guard through the real browser executor. Verify missing and stale Guards produce no effects. |
| `SOURCE_ROOM_SCENARIO_RECOVERY_UNVERIFIED` | Delay a successful read and let recovery run through normal events with production retry timing intact. |
| `SOURCE_ROOM_SCENARIO_CLIENT_UNVERIFIED` | Bind the actual Room client and capture its effective options and commands at the local transport boundary. |

For the optional [data recovery helper](./data-dependency-recovery.mjs),
select `cold-start` or `slow-io` as applicable and copy the helper into
`test/randseed/support/`. Create a fresh game-bound driver for each helper
case.

```js
import { verifyDataDependencyRecovery } from "./support/data-dependency-recovery.mjs";
import { createGameDriver } from "./bind-data-driver.mjs";

export default context => verifyDataDependencyRecovery(context, createGameDriver);
```

Bind `run(step)` to the real game and its client. Use synthetic records
and substitute only the external transport and time in the fixture.

| `step.type` | Driver action |
| --- | --- |
| `open` | Open or replace `scope`, provide the known minimum `minRevision`, and arrange a successful reply with `revision` after `delayMs`. Retain any earlier callback so the test can deliver it against the new Room. |
| `advance` | Advance the controlled clock by `ms` and deliver ordinary lifecycle, tick and transport events. Preserve the production retry state. |
| `submit` | Exercise a dependent user intent keyed by synthetic `id`. Observe the actual sent action ID and leave it pending after HTTP 202. |
| `unrelated` | Exercise a real action independent of the read and observe its effect. |
| `receipt` | Deliver `status` (`applied` or `rejected`) with optional action `id` through the normal client transport. Exercise missing, unrelated, matching and repeated IDs. |

`observe()` synchronously returns the active `scope`, authoritative
`verified` and `revision` (`null` while unverified), and live
`guardReady`. Report `maxReadFlights` as the measured peak concurrent
reads for the same scope and key. Return `dispatchedIds` captured at the
transport boundary, `pendingId` (`null` when settled), and the cumulative
`effects` and `unrelatedEffects` measured from the exercised paths.

The helper uses an eventual 2,300 ms success after local 900 ms and 1,200 ms
checkpoints and a retry opportunity at 1,500 ms. The fixture expects one
in-flight read per scope and key. Other safe bounded retry policies can supply
equivalent game-bound assertions. Exercise older revisions and replaced
Rooms with separate cases. Record authorized Preview evidence for actual
host reads, guarded actions and receipts independently of the local results.

### Test Room entry against game code

Select `multi-room` in your plan using
`{"version":1,"capabilities":[],"scenarios":["multi-room"]}`. Copy the SDK
`protocol/quality/room-connection.mjs` into `test/randseed/support/`. Put this
module in `test/randseed/multi-room.test.mjs`.

```js
import { verifyRoomConnectionLifecycle } from "./support/room-connection.mjs";
import { createDriver } from "./bind-room-driver.mjs";

export default context => verifyRoomConnectionLifecycle(context, {
  entry: "on-demand",
  targetProtocol: 2,
  createDriver,
});
```

Create `bind-room-driver.mjs` beside the test. Its `createDriver` binds the
game's actual Room controller to a local transport double. Return
`start`, `play`, `attemptAction`, `leave`, `emit` and `observe`.
Route `emit(target, event)` to current or previous callbacks using the
helper's status, snapshot and players events. Return actual UI `onlineCount`
and `snapshotId` from `observe`, with effective constructor `options` and
`admissions`, `actions` and `disconnects` call counts. Report a null count
until a current roster arrives and a null ID when no snapshot is displayed.

Use `entry: "automatic"` for a shared lobby that joins on authorized entry.
Use `targetProtocol: 1` for a verified v1 host. Leave it undefined when the
target protocol is unknown so the check stays `UNVERIFIED`. Commit and run preflight.
Verify a deliberate failure, then verify target Match, first observation
and reconnect separately in authorized Preview.

| Scenario ID | Example assertions and faults |
| --- | --- |
| `cold-start` | Load an authoritative baseline without duplicate credit, reconcile a 409, and release the lock after an empty batch. Fail a terminal settlement write and restart without another tick. Verify durable recovery and idempotence by match identity. |
| `multi-room` | Verify locked state preservation and stale connection rejection. Test readiness and snapshot events in both orders. Display the final snapshot after close while input stays locked. |
| `slow-io` | Tick and join progress with a pending read and no stale private projection after membership changes. |
| `clock` | Verify missing and recovered samples deduct time once and ordinary ticks refresh the projection. For Guard v2, verify delays against the action's policy, expiry ordering when applicable, and no added effects from rejection or duplicate delivery. For authoritative clock actions, verify trusted time precedence, calendar or cooldown boundaries, persistence, and any countdown. Reconcile ambiguous requests before retry. |
| `assets` | Read more than 100 records across pages, merge by stable ID, and preserve authoritative fields when an Archive entry is sparse. |
| `payments` | Run the [independent payment checks](./payments.md) against production game handlers with offline doubles. |
| `version-build` | Reconnect keeps the assigned Room version and full session URL. Test one retry on explicit scope change in the sample. Preflight checks build artifacts separately. |

For ordinary script scenarios, the SDK runner calls the selected module's
default export as a `node:test` scenario. Await the work you assert on. Use the supplied
strict `assert.ok`, `assert.equal`, or `assert.deepEqual` so successful
assertions count as evidence. `capabilities` is the declared list and
`skip()` marks a scenario `UNVERIFIED`. A failed assertion or thrown callback
fails the scenario, including an assertion that the callback catches.
Do not call `process.exit`. Missing, skipped, timed-out, and assertion-free
scenarios cannot pass. Run the SDK command to collect evidence from these
default exports. For `payments`, the CLI only parses the static descriptor.
The dedicated verifier drives the linked production code with offline
collaborators and checks inventory independently.

To try the sample, copy this guide's sibling `kit.mjs`, `adapter.mjs`,
`randseed.quality.json`, and `test/randseed/` into a disposable repository.
Add a v19 deployment workflow and a separate static output with a valid
`dist/index.html`, commit, then run the default preflight. A scenario that
passes its assertions using the supplied synthetic adapter reports
`QUALITY_SCENARIO_SAMPLE_ONLY` as `UNVERIFIED` with the assertion count.
With all other checks green, this exits 2. Failed assertions still fail.
Use this result to check wiring, then replace calls to the sample adapter
with imports from your game. Kit helpers alone do not trigger sample-only
reporting. The marker covers this supplied model. Review other fixtures
and custom tests to confirm what they exercise.

## Read the results

Use `--json` for structured `findings`, `checks`, and `fixes`. Record the
report's scope and revision when known and the process exit status. Count each
finding once. Inspect its linked checks and fixes for evidence, or summarize
those arrays directly with older CLI versions.

| Category | Meaning |
| --- | --- |
| `CODE_RISK` | Source evidence warrants a fix or review. Use the linked check and blocking status to distinguish required evidence from advice. |
| `CONFIG_WARNING` | Review the selected configuration and any suggested cleanup. |
| `READ_ONLY_SKIPPED` | Inspection skipped work that needs a full run. A grouped finding retains the individual scenario names and checks. |
| `ENVIRONMENT_BLOCKED` | The environment lacks an applicable build or verification prerequisite. |
| `VALIDATION_REQUIRED` | A check or test needs more evidence. |
| `PREVIEW_REQUIRED` | Verify the deployed game separately in authorized Preview. |

Retain each finding's priority and blocking status. Use `repairSteps` to
identify the fix and `verification` for scenarios, tools, and acceptance
criteria. A listed command applies to trusted committed game code. Use the
check results to verify execution and acceptance. Missing evidence remains
`UNVERIFIED`.

Quality checks name their group. Selected scenario results include the file and assertion count
when execution returns evidence. A failed check exits 1, including when
another check is `UNVERIFIED`. Missing required evidence or invalid usage exits
2. An exit of 0 applies only to the selected checks. Preflight can report
required source findings without a quality plan or gameplay declaration.
Without selected game-bound assertions, local gameplay remains unverified.
Record the commit and per-scenario outcomes. Verify authorized Preview,
deployed persistence, and browser behavior separately.

## Reproduce the Chess source regression

From this SDK checkout, run the maintainer check with a clean local Chess
checkout at either linked revision. It runs the source checks offline and
verifies the expected warning locations. No game dependency install or
external game invocation is needed.

```sh
node scripts/check-chess-preflight.mjs /path/to/Chess
```

| Revision | Expected source and configuration advice |
| --- | --- |
| [51a8ac0](https://github.com/TJDominos/Chess/commit/51a8ac0939853bebbf6d0c84efa19262f2ab6245) | 16 required warning locations. The new Observation evidence warning at `src/services/live/randseedRoomAdapter.ts:187` joins the 15 previous findings, including four awaited I/O sites, clock fallback and seven long files. |
| [b758aec](https://github.com/TJDominos/Chess/commit/b758aec86afaf29b50b1e92542f013b29403c3f4) | 6 required warning locations. The new Observation evidence warning at `src/services/live/randseedRoomAdapter.ts:190` joins the five previous findings, including clock fallback, durable settlement and reconnect order. |

The underlying read-only CLI exits 2 for the expected
`ROOM_OBSERVATION_TARGET_UNVERIFIED` result. The maintainer command exits 0
when the checks and warning locations match its baseline. Other failed or
unverified checks fail the command.

Additional source guidance may appear. Both snapshots still warn about a
parent-window reference. The updated snapshot's build failed the original v19 browser
artifact check on `window.parent` from game code and its pinned browser SDK.
The offline regression establishes warning coverage. A failed browser
artifact check still blocks game scenarios through build-mode preflight.
