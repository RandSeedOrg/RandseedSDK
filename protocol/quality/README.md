# Game quality preflight

Run the deployment preflight from your game root using a reviewed SDK
checkout. No game dependency installation or quality configuration is needed
for the offline review. Use Node.js 20 or later.

```sh
node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight --read-only
```

Omit `--read-only` on Linux with Node.js 24 to check the game's committed
`HEAD` through the v19 build and package checks, then run selected local
scenarios. The same command is available as `randseed preflight` with the
reviewed Git SDK installed. See the [deployment prerequisites](../../README.md#deployment-preflight).

## Review source warnings

Warnings suggest what to inspect and how to follow up. The source scan uses
bounded heuristics and skips common dependency, generated, and test paths.
Only the final v19 artifact scan verifies the deployment rule for blocked
browser references, including bundled code. No source warning changes the
exit status by itself.

| Warning code | Review and follow-up |
| --- | --- |
| `SOURCE_SHELL_ESCAPE` | Review direct window access and use the supported browser SDK host connection. Rebuild and validate the final assets. |
| `SOURCE_ROOM_WALL_CLOCK` | Review wall-clock reads affecting replayable Room decisions. Use authoritative callback time where supported, such as `ctx.serverTimeMs` in compatible Guard v2 ticks. |
| `SOURCE_ROOM_AWAIT_IO` | Review awaited network or game data operations in Room callbacks. Bound work and waits, move slow pagination off the callback path, and preserve revision checks. |
| `SOURCE_FILE_LENGTH` | Review whether a source file over 500 lines mixes responsibilities that can be extracted. |
| `NPM_ROOT_LOCK_DRIFT` | Compare direct declarations with the root record in the selected npm v2 or v3 lockfile. Refresh the lock in a clean copy using CI's Node.js and npm versions and verify with `npm ci`. |
| `SDK_PIN_REQUIRED`, `SDK_LOCK_PIN_MISMATCH` | Use an exact published browser SDK release or a reviewed full commit for the Node Server SDK from the RandSeedOrg/RandseedSDK Git repository root. For a selected npm lock, check both the root declaration and resolved entry. |

Warnings include a path and, when available, a source line or manifest field.
An offline lock check cannot resolve transitive dependencies or confirm a
release's availability, compatibility, or inclusion in an artifact.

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
- `capabilities` is a unique list of applicable names. Use `[]` for none.
- `scenarios` is a nonempty unique list of scenario IDs from the table below.
  Every selected scenario is required. Use regular files and directories at
  `test/randseed/<id>.test.mjs`. Each file is limited to 1 MiB.
- `room` is optional and requires the `room` capability. Only `players` and
  `options` are accepted. `players` defaults to `["seat-a", "seat-b"]` and
  accepts 1 to 64 unique synthetic IDs of 1 to 64 ASCII letters, digits,
  underscores, or hyphens. `options` is a JSON object and defaults to `{}`.
- The plan accepts only the keys above and selects fixed paths.

| Capability | Evidence required when declared |
| --- | --- |
| `room` | Run the existing Room integration checker against the verified standard package's staged Node entrypoint on an ephemeral loopback port. The build CLI uses Linux Node 24 and supports the generic Node runtime or an explicit Node 24 runtime. Use compiled SDK validators from the reviewed checkout or prepared Git package. |
| `sdk` | Verify each declared RandSeed npm browser or Git Node Server SDK pin against the selected npm v2 or v3 lockfile. Missing or unsupported evidence stays `UNVERIFIED`. |
| `persistence` | Select `cold-start` or `multi-room` and assert the promised game behavior. |
| `guardV2` | Select `clock` and verify the game's guard and timeout ordering. |
| `purchases`, `statistics` | Select `assets` and verify each selected behavior. |

Missing selections report `QUALITY_COVERAGE_MISSING`. A passing scenario
covers only what its assertions exercise. Capability labels do not establish
coverage or verify the target host. Use the [Room preflight](../room-preflight.md)
for an independently started server when automatic probing is unavailable.
Verify the actual startup environment and host separately.

## Bind tests to the game

Use the [six scenario modules](./test/randseed) as examples. Each imports a
synthetic game from `../../adapter.mjs`. When adopting a module, bind its
calls to your game's actual implementation and inject doubles for external
services. The [test kit](./kit.mjs) provides a deferred result, a revisioned
record, and paginated data with a synthetic cursor. The sample model is
only evidence about the sample. Prefer separate frontend output so the
static export does not copy test inputs and modules into the browser bundle.

| Scenario ID | Example assertions and faults |
| --- | --- |
| `cold-start` | Load an authoritative baseline without duplicate credit. Surface read failure, reconcile a 409 using fresh state, and release the lock after an empty batch. |
| `multi-room` | Open-room refresh, locked state preservation, stale reconnect results discarded, and input blocked until ready. |
| `slow-io` | Tick and join progress with a pending read and no stale private projection after membership changes. |
| `clock` | Authoritative expiry, no additional effects from rejection, and distinct recovery for explicit stale-tick rejection and ambiguous requests. |
| `assets` | Integer units conserved, purchase retry identity kept separate from event deduplication on `item_granted`, and more than 100 records across pages read without duplicates. |
| `version-build` | Reconnect keeps the assigned Room version and preserves the full session URL. Build artifacts are checked separately by preflight. |

The SDK runner calls the default export of each selected ECMAScript module
as a `node:test` scenario. Await the work you assert on. Use the supplied
strict `assert.ok`, `assert.equal`, or `assert.deepEqual` so successful
assertions count as evidence. `capabilities` is the declared list and
`skip()` marks a scenario `UNVERIFIED`. A failed assertion or thrown callback
fails the scenario, including an assertion that the callback catches.
Do not call `process.exit`. Missing, skipped, timed-out, and assertion-free
scenarios cannot pass. Run the SDK command to collect evidence from these
default exports.

To try the sample, copy this guide's sibling `kit.mjs`, `adapter.mjs`,
`randseed.quality.json`, and `test/randseed/` into a disposable repository.
Add a v19 deployment workflow and a separate static output with a valid
`dist/index.html`, commit, then run the default preflight. Use the sample
to understand the reporting and replace the model before evaluating a game.

## Read the results

Use `--json` for structured `checks` and `fixes`. Quality checks name their
group and selected scenario results include the file and assertion count
when execution returns evidence. A failed check exits 1. Missing required
evidence or invalid usage exits 2. An exit of 0 applies only to the selected
checks. Without a quality plan the deployment exit behavior is unchanged
and the report says local gameplay remains unverified. Record the commit and
per-scenario outcomes. Verify authorized Preview, deployed persistence, and
browser behavior separately.
