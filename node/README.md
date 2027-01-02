# RandSeed Node.js Server SDK

The Node.js SDK implements the shared [Room Host Protocol v1](../protocol/room-host-v1.md)
and is maintained in the public [RandseedSDK repository](https://github.com/RandSeedOrg/RandseedSDK).

Use the [SDK interface levels](../docs/sdk-interface-levels.md) to decide
which callbacks, helpers, and host checks apply to your game. A Room server
implements the core `GameServer` callbacks; private views, semantic receipts,
persistent game data, and Agent support become required when the game
depends on them.

## Install from GitHub

Discover the candidate from the official RandseedSDK default branch without
running its code. The root Git package is `@randseed/server-sdk`. Use the
separate `@randseed/game-sdk` npm package for browser code.

```sh
sdk_sha=
sdk_dir="$(mktemp -d)" &&
  git clone --no-checkout --single-branch --branch main https://github.com/RandSeedOrg/RandseedSDK.git "$sdk_dir" &&
  sdk_sha="$(git -C "$sdk_dir" rev-parse --verify 'refs/remotes/origin/main^{commit}')" &&
  printf '%s\n' "$sdk_sha"
```

Stop to review the exact commit's source, package.json, prepare and build
scripts, package-lock.json, and dependencies. Use Git to inspect those files
without running them. If discovery fails or review evidence is missing, stop.
After review, keep the same shell and run from your game server project.

```sh
test -n "${sdk_dir:-}" && test -n "${sdk_sha:-}" &&
  test "$(git -C "$sdk_dir" rev-parse --verify 'HEAD^{commit}')" = "$sdk_sha" &&
  npm install --save-exact "git+https://github.com/RandSeedOrg/RandseedSDK.git#${sdk_sha}" --no-audit --no-fund
```

The install can run the reviewed Git package's prepare and build scripts.
Verify the game lockfile records the official repository and the same
full SHA. npm can represent that lock as a Git SSH URL. Verify that transport
in CI. Commit the manifest and lockfile together, then use `npm ci` for
ordinary builds of that reviewed lock. For intentional updates, repeat the
discovery and review before installing the new exact commit.

The private root package's `0.0.0-git` version is a metadata placeholder.
Different sources or commits can report the same version. Treat the skill
URL and its revision as documentation references only. Use the resolved
Git source and installed artifacts for SDK identity and contracts. A
Gamecreator workspace package alone cannot establish them.

Check the installed exports and declarations for the APIs your game uses.
For example, verify the server runner and executable from the game project.

```sh
node --input-type=module -e 'import { createGameServer } from "@randseed/server-sdk"; if (typeof createGameServer !== "function") process.exit(1)'
test -x ./node_modules/.bin/randseed-room
```

Confirm that the binary resolves to the installed SDK's
`node/bin/room-check.mjs`. Older artifacts can lack the CLI. Use the
[preflight guide](../protocol/room-preflight.md) for the reviewed checkout
fallback and record which commit supplied the CLI.

The SDK supports Node.js 20 or later. For hosting, choose fixed runtime
`nodejs-22` or `nodejs-24` and rebuild the game entrypoint and SDK into a
single-file ESM bundle. Run `doctor`, `validate`, and `integration` against
your disposable local Room artifact before claiming local alignment.
Record observed mismatches as `FAIL` and missing evidence as `UNVERIFIED`.
Target-host readiness requires separate Preview evidence.

## Minimal server (JavaScript)

```js
import { createGameServer } from "@randseed/server-sdk";

const game = {
  manifest: () => ({
    title: "My Game",
    version: "1.0.0",
    minPlayers: 1,
    maxPlayers: 4,
    tickRateHz: 20,
    persistentTable: false,
  }),
  init: () => ({ state: { score: 0 } }),
  tick: (_context, state) => ({ state, broadcasts: [], persist: false }),
  onPlayerJoin: (_playerId, state) => ({ state }),
  onPlayerLeave: (_playerId, state) => ({ state }),
  isGameOver: () => ({ over: false }),
};

createGameServer(game, Number(process.env.PORT ?? 8080));
```

Save the example as `server.mjs` in your game project and start it locally:

```sh
RANDSEED_GAME_ID=local-game PORT=8080 node server.mjs
```

Use [Room preflight](../protocol/room-preflight.md) against your own running
game. Set `PREFLIGHT_PLAYERS='["seat-a"]'` for the minimal example.
The platform supplies the canonical `RANDSEED_GAME_ID` to the server process.
The SDK uses it for health checks and Agent player-view scope checks. A missing
ID makes these endpoints unavailable; invalid or conflicting configured IDs
prevent startup. The optional `gameId` argument only checks for a conflict;
it cannot replace a missing platform ID. Local fixtures must explicitly set
`RANDSEED_GAME_ID` to their test ID. Never substitute a repository slug,
deployment ID, or guessed value in a deployed game.

For matchmaking, `minPlayers` is the minimum number of assigned players the
RandSeed platform needs before starting a match. It must be at least `1`; a
zero-player start is not supported. A single-player game uses
`minPlayers: 1`. `maxPlayers` must be at least `minPlayers` and is the room's
seat cap, not a required fill count. Assigned players are not the same as
connected WebSockets. For example, `minPlayers: 2, maxPlayers: 4` may start
with two assigned players and leave two seats open. To require an exact roster size,
set both values to that size. More players can join after startup only while
the game reports `joinable: true` and seats remain below `maxPlayers`.

`createGameServer` starts the HTTP server and returns its Node.js
`http.Server`. It exposes the lifecycle routes listed in the protocol, validates
requests and game responses, limits request bodies to 1 MiB, and returns
sanitized errors for failed game callbacks. It also exposes the stateful
`/stream` WebSocket contract from
[`Session Stream v1`](../protocol/session-stream-v1.md). Stream hydration
requires the active roster, each step must advance one contiguous tick, and
per-player views are matched exactly to the active seats with no canonical-state
fallback. `actionResults` are returned in `stepResult` and in replay hydration.
Use the SDK's routes and `PlatformClient` for host-provided room services.
For uncertain outcomes, reconcile against authoritative state or a matching
receipt before retrying a non-idempotent action.

## Run the authoritative private Room template

Start from the [authoritative Node example](./examples/authoritative-room.mjs)
for a new private Room on a compatible host. From the SDK repository root,
with Node.js 20+ and port `8080` free, build and start the example:

```sh
npm ci
RANDSEED_GAME_ID=local-game PORT=8080 node node/examples/authoritative-room.mjs
```

From a second terminal at the SDK repository root, run:

```sh
export RANDSEED_GAME_ID=local-game PORT=8080
node node/bin/room-check.mjs doctor
node node/bin/room-check.mjs validate
node node/bin/room-check.mjs integration
```

For your game, start its own disposable entrypoint or unpacked artifact on a
dedicated local port. Use only synthetic players and options, with no credentials
or real data. A game project with the CLI included in its installed SDK can use
`./node_modules/.bin/randseed-room` with the same subcommands. `doctor` checks
health and identity, `validate` checks the manifest, and `integration` exercises
the local lifecycle, including rejoin and the empty roster. The target host
remains `UNVERIFIED`. See [Room preflight](../protocol/room-preflight.md).

## Private room-host player views

Public manifest wire format (omit the three private fields):

```json
{
  "title": "Room Counter",
  "version": "1.0.0",
  "minPlayers": 2,
  "maxPlayers": 4,
  "tickRateHz": 5,
  "persistentTable": false
}
```

In the Node manifest for a new private game, set `playerViewMode: "private"`
and `activeRosterVersion: 1`. The capability requires a compatible host and
is independent of `playerViewSchemaVersion`, which defaults to `1` in private
mode. An explicit schema version of `1` is accepted only with private mode.
Other versions, `null` declarations, and `playerViewMode: "public"` are invalid.

Omitting `activeRosterVersion` selects legacy host behavior and fails
CLI readiness.

A valid `optionsSchema` is a JSON Schema object or boolean (not `null`, an
array, string, or number). For example:

```js
optionsSchema: {
  type: "object",
  properties: { mode: { type: "string", enum: ["casual", "ranked"] } },
  additionalProperties: false,
}
```

The SDK checks that the manifest value has this object-or-boolean shape; it
does not execute the schema against the supplied match options.

Opted-in private manifest with an explicit projection schema version:

```json
{
  "title": "Hidden Hand",
  "version": "1.0.0",
  "minPlayers": 2,
  "maxPlayers": 4,
  "tickRateHz": 5,
  "persistentTable": false,
  "playerViewMode": "private",
  "playerViewSchemaVersion": 1,
  "activeRosterVersion": 1
}
```

The host initializes the active roster from `config.players`. A Leave removes
a player from the active roster and retains their assigned seat. A later Join
can reactivate that seat without using more capacity. Build private views only
for active players.

For private HTTP lifecycle requests, `/tick`, `/onPlayerJoin`,
`/onPlayerLeave`, and `/onCommand` must include the host's current active roster
in `players`. Join and leave requests carry the post-event roster: it includes
the joining player and excludes the leaving player. The Node SDK validates this
roster before invoking the game callback, so a callback-side fallback cannot
repair an omitted roster. A missing roster is rejected with `400 WRONG_ROSTER`;
`null` is invalid, not an empty roster. After the final leave, send an explicit
`players: []` where the empty roster is valid and return `playerViews: {}`.

The SDK supplies the roster as an optional third callback argument to `tick`,
`onCommand`, `onPlayerJoin`, and `onPlayerLeave` so existing two-argument
callbacks remain source-compatible. Return one `playerViews[playerId]` JSON
value for every active player from `init`, `tick`, `onPlayerJoin`,
`onPlayerLeave`, and `onCommand`. The SDK rejects missing, malformed,
missing-key, extra-key, or oversized views; each serialized view is at most
64 KiB and the entire JSON map is at most 1 MiB.

The returned `state` remains canonical and is for the trusted room host only.
Each per-player view must exclude opponent-private data, hidden random state,
and all other non-recipient secrets. The host must deliver only the map entry
for the authenticated recipient; missing views never fall back to canonical
state. These SDK checks cannot determine whether a game callback classified
every field correctly. Do not have a browser call the lifecycle endpoints.

Stream hydration also requires an explicit active `players` roster; the SDK
does not infer authoritative membership from `state.players`. For a private
checkpoint after the final leave, send `players: []` and `playerViews: {}`.
See [Session Stream v1](../protocol/session-stream-v1.md#hydration-and-recovery)
for the complete hydrate and replay contract.

For deployment, `RANDSEED_GAME_ID` must be the actual platform-assigned RandSeed
Game ID matching `^[A-Za-z0-9_-]{1,64}$`; do not use a repository slug, guessed
ID, or runtime label. The SDK listens on the supplied port (the examples use
`PORT` with `8080` as the local default). Check both endpoints on the actual
bound port:

```sh
curl --fail http://127.0.0.1:8080/health
curl --fail http://127.0.0.1:8080/manifest
```

`/health` checks process availability and the configured platform Game ID;
`/manifest` independently checks and returns the game configuration. A healthy
process does not by itself prove the manifest is valid or that platform private
routing is enabled.

### Private roster readiness troubleshooting

Before release, verify the selected host accepts `activeRosterVersion: 1`
and implements the private lifecycle and per-recipient delivery in authorized
Preview. Older hosts can omit the required roster and cause `400 WRONG_ROSTER`.
Keep release blocked on an incompatible host and preserve private validation.

When diagnosing a private game, inspect the host-to-container request for each
route and compare its `players` value with trusted active membership at that
transition. Do not substitute assigned seats, seat capacity, or an arbitrary
`state.players` property. An omitted required roster is rejected with
`400 WRONG_ROSTER` before the callback runs. Other `400 WRONG_ROSTER` responses
can have different causes; inspect the diagnostics rather than inferring that
the callback did not run. For adapters that source membership from game-specific
data, independently validate join, leave, reconnect, restart/hydration,
final-empty-roster, and recipient-privacy behavior.

`RUNTIME_TICK_FAILED` is a general initial-advance failure, not proof that the
active roster was omitted. Check the actual SDK and host/runtime versions and
diagnostic response before attributing a failure to roster readiness. A
successful health check, a public-mode test, or one reported deployment does
not establish that every host or game satisfies the private-view contract.

## Data continuity across releases

The callback `state`, session checkpoints, and between-match carryover support
recovery of the room and runtime version that produced them; they are not an
all-time game database. On RandSeed, rooms are pinned to a game, environment,
and runtime version. Activating a new runtime version does not automatically
copy the old room state into the new version. In particular, do not implement
all-time rankings, progression, or inventory only in room state, a bounded
`roundHistory`, browser memory, or `persistentTable` carryover.

Use an explicitly durable game-level store with stable game/player keys and
documented cross-release retention. Version its stored schema separately from
the runtime release, and implement/test migrations or backfills when its
meaning or shape changes. A bug-fix deployment should preserve historical
rankings when their metric meaning is unchanged; if the ranking is intentionally
per-version or per-season, make that scope explicit in its key and UI.

The game owns its data schema and can read back records through a storage API,
but the API must have the right scope. On the current Gamecreator host,
`PlatformClient.sql` reads and writes the active GameRoom Durable Object's SQL
database; it is room-scoped, not a database shared by every room for the game.
`kvGet`/`kvPut` use an in-memory map belonging to that room and are not durable
across room-object restarts. These methods are suitable only for data whose
lifetime is intentionally limited to that room.

`persist: true` requests room-state snapshotting; it does not write an
independent game-level record. Do not put an all-time leaderboard in
`PlatformClient.sql`, `PlatformClient` KV, room state, or carryover and assume
it will be visible from a newly allocated room or runtime version.

For match results, emit Result Units and verify the host's archive acceptance.
The Archive result-query API remains reserved for trusted platform services;
Result Units are not directly queryable by game code. The current Server SDK
source separately includes the opt-in `platform.data` document API described
below. Its Gamecreator host gate is off by default, and this API does not
provide general Result Unit queries or arbitrary analytics.

## Explicit game-owned data (Game Data protocol v1)

The Server SDK source exposes `PlatformClient.data` for explicitly authored
JSON records shared across rooms and runtime releases of the same game and full
environment. The Gamecreator host gate `GAME_DATA_STORE_ENABLED` is off by
default; an SDK method existing is not a production availability promise.
`DataPlugin` is separate and remains disabled. The host—not the game request,
browser, room ID, or runtime version—derives the game/environment scope from
verified room admission. Public, preview, and sandbox environments, as well as
dev, test, and production deployments, are isolated.

When you use `platform.data`, confirm `GAME_DATA_STORE_ENABLED=true` on the target
host. Saves kept only in room memory can disappear on restart. Gather code
evidence and verify synthetic readback after a restart and from a new release.
See the [SDK adoption scan](../protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan)
and the [required persistence check](../protocol/game-data-integration.md#required-persistence-check).

This is forward-only. Only values that game code explicitly writes are stored;
there is no automatic copy of Room SQLite, snapshots, KV, old Result Units,
Blackjack results, legacy client-reported boards, profiles, principals, or R2
replays. A `platform.data` call and a Room transition are separate Durable
Object operations: they are not atomic and the callback is not a durable
outbox. The SDK does not automatically retry or reconcile them. See
[Errors and recovery](#errors-and-recovery) before retrying a mutation. Exact
committed-transition mirroring is not available in this stage.

```ts
import { PlatformClient } from "@randseed/server-sdk";

const data = new PlatformClient().data;
await data.registerSchema("seasonScores", {
  version: 1,
  fields: { season: "number", score: "number", label: "string" },
  indexes: ["score"],
  compoundIndexes: [["season", "score"]],
});

const prior = await data.get("seasonScores", "player-summary");
await data.put({
  idempotencyKey: "match-42/player-summary",
  collection: "seasonScores",
  id: "player-summary",
  expectedRevision: prior?.revision ?? 0,
  value: { season: 2026, score: 1200, label: "final" },
});
const page = await data.query({
  collection: "seasonScores",
  where: [{ field: "season", op: "eq", value: 2026 }],
  orderBy: { field: "score", direction: "desc" },
  limit: 50,
});
```

The compound query above requires the declared ordered pair
`["season", "score"]`; it supports one equality filter on `season`, then
ascending or descending ordering on `score`. A document ID is the stable tie
breaker. Same-field queries use a declared single-field index; an unfiltered
query can list by document ID. Other cross-field predicates/orderings, multiple
filters, joins, offsets, arbitrary SQL, and unbounded scans are explicitly
unsupported. Aggregates are limited to `count`, `sum`, `min`, `max`, and `avg`
over a declared numeric field, with at most one single-index filter and an
explicit scan limit of at most 1,000. Unsupported plans and exceeded bounds
return errors rather than falling back to a scan. Aggregates exactly accumulate
stored binary64 values and round the final result to nearest-even; unsafe integer
results return an error. JSON integers outside the JavaScript safe-integer range
are rejected; Node also rejects non-finite numbers and negative zero before
sending.

Writes use revision-based compare-and-swap and tombstones; recreating a deleted
record must use its tombstone revision. `mutate` applies at most 25 unique
records atomically within one request. Repeating an idempotency key with the
same payload returns its original receipt; changing that payload conflicts.
Schema upgrades are additive, and old releases may re-register their unchanged
schema; new sparse fields must not break old writers. Do not newly index a
previously unindexed string field, because the index length bound could reject
old values. Consult the [Game Data v1 protocol](../protocol/game-data-v1.md)
for exact wire fields, errors, compatibility rules, and quotas.

The service caps each document at 64 KiB, a write request at 512 KiB, query
pages at 100, collections at 32 per game/environment scope, fields at 32 per
collection, single and compound indexes at 16 each per collection, live records
at 8,192 per scope, stored records including tombstones at 16,384 per scope,
and live serialized data at 128 MiB per scope. Archive-wide across environments,
it caps declared indexes at 128 and normalized query-index entries at 16,384.
It retains at most 4,096 idempotency receipts per scope for 30 days and 4,096
pagination cursors per scope for 15 minutes. Rate is 120 requests per room per
minute, with at most 10,000 tracked rooms per scope. These caps are part of the
contract, not target capacity guarantees.

### Errors and recovery

These fetch-boundary distinctions describe the TypeScript Server SDK; Rust and
the wire protocol are unchanged. The SDK never retries automatically.

- Local validation and JSON serialization errors occur before fetch and are
  not wrapped as transport errors. For example, invalid names/revisions and
  cyclic values or other values that cannot be JSON-serialized remain local
  failures.
- A same-realm `TypeError` thrown or rejected by `fetch` becomes
  `PlatformDataTransportError`, a `TypeError` with code
  `GAME_DATA_TRANSPORT_ERROR` and fixed message
  `Game data fetch failed with a TypeError; request outcome is unknown.` It has
  no HTTP status, cause, or `retryable` property. It identifies only the fetch
  failure boundary: it does not say whether the host received or committed a
  write. Fetch `AbortError` and other non-`TypeError` values are rethrown
  unchanged; an abort is not proof that a write did not commit.
- HTTP non-2xx responses become `PlatformDataError` with HTTP `status`, a
  sanitized stable `code`, and `retryable`; branch on `code`, not message text.
  The fetch-only catch does not include response parsing. The SDK catches
  response JSON parsing failures: an HTTP error with an unreadable body uses
  `GAME_DATA_HTTP_ERROR`, while a successful HTTP response with an unreadable
  or invalid success envelope uses
  `GAME_DATA_INVALID_RESPONSE`. The original body parsing error is not exposed.
  The SDK checks the outer `success`/`data` envelope but does not completely
  validate nested write-receipt fields at runtime.
- A failed read is not an absent record: only a successful `get` returning
    `null` means no record was found. A thrown write error is not a generic
    commit-status result: transport errors or unreadable responses can leave the
    outcome unknown. The specific HTTP code still matters; for example, conflicts
    require reconciliation below.

On `DATA_REVISION_CONFLICT` (HTTP 409), reread the record and reconcile the
original business intent, or stop. Do not take a stale value and merely replace
its `expectedRevision` with the newly read revision. Tombstones retain their
revision; recreating a deleted record must use that revision.

If intentionally retrying a mutation whose outcome is unknown, do so only
within the 30-day receipt-retention window, using the same game and complete
environment, idempotency key, and complete identical request, including every
mutation and `expectedRevision`. After that window the receipt may no longer be
available and the outcome may remain unknown. A typed receipt in TypeScript is
not a substitute for validating its nested fields or for the host's idempotency
contract.

## Result Units

Declare versioned result-unit types and metric aggregations in the manifest,
then return completed units from any lifecycle transition. A match can emit
multiple round, lap, stage, or match units; this contract does not require one
winner or a generic score. See the [Result Unit protocol](../protocol/room-host-v1.md#result-units-and-metrics)
and [shared event fixture](../protocol/fixtures/game-result-event-v1.json).

```ts
const resultDefinition = {
  version: "results-v1",
  unitTypes: ["round"],
  metrics: [
    { id: "roundsPlayed", scope: "participant", unit: "rounds", unitTypes: ["round"], aggregation: "sum" },
    { id: "roundsWon", scope: "participant", unit: "rounds", unitTypes: ["round"], aggregation: "sum" },
    {
      id: "winRate",
      scope: "participant",
      unit: "ratio",
      unitTypes: ["round"],
      aggregation: { type: "ratio", numeratorMetricId: "roundsWon", denominatorMetricId: "roundsPlayed" },
    },
  ],
};

const game = {
  manifest: () => ({
    title: "My Game", version: "1.0.0", minPlayers: 1, maxPlayers: 4,
    tickRateHz: 20, persistentTable: false, resultDefinition,
  }),
  tick: (_ctx, state) => ({
    state,
    persist: true,
    resultUnits: [{
      schemaVersion: 1,
      eventId: "match-42-round-3",
      matchId: "match-42",
      unitId: "round-3",
      unitType: "round",
      rulesVersion: "rules-v1",
      definitionVersion: "results-v1",
      participants: [{ playerId: "player-a", outcome: "win", metrics: { roundsPlayed: 1, roundsWon: 1 } }],
    }],
  }),
};
```

`validateGameResultDefinition`, `validateGameResultEvent`, and
`validateGameResultUnits` are exported for direct validation. Supply a
definition to validate declared metric IDs and scopes. The HTTP host checks
shape and size; the trusted room host must additionally validate the published
definition version, active match, authenticated roster, durable delivery, and
Archive idempotency. Use stable event IDs across retries. The SDK does not
persist or deliver results and does not provide statistics queries.
`resultDefinition.version` versions the meaning/schema of result metrics; it is
not the game release or runtime version. Keep it stable for bug fixes that do
not change metric meaning. When its meaning changes, plan how readers will
combine or migrate the old and new result series. Never assume that emitting a
Result Unit creates a cross-version leaderboard. The game can query archived
results only if the target platform exposes an authorized Archive query API;
otherwise, write a durable game-level projection through an available storage
service and read it back there.

For TypeScript, import `type GameServer` from the same package and declare
`const game: GameServer<State> = ...`. Set `"type": "module"` in a JavaScript
project's `package.json`, or use an `.mjs` entry point.

## Optional authorization for exact Lobby entry

The callback is optional until a compatible host enables exact Lobby entry
for the game release. Pin a reviewed Node.js SDK revision that provides
`GameServer.authorizeLobbyEntry(input, state)`. The host invokes the callback
after game initialization. It sends the verified actor, opaque Match
reference, stable operation ID, and any verified invitation context with the
current committed game state. A request from a listing omits invitation
context.

For example, a game can store its own entry eligibility by Match reference:

```js
const game = {
  ...existingGame,
  authorizeLobbyEntry(input, state) {
    const eligible = state?.matches?.[input.reference]?.eligiblePlayerIds;
    return { allowed: Array.isArray(eligible) && eligible.includes(input.playerId) };
  },
};
```

Return only `{ allowed: true }` or `{ allowed: false }`. Keep the callback
read-only and repeatable when the host retries the same operation ID.
The host checks current identity, target and capacity before it finalizes an
entry. Missing handlers, malformed responses and timeouts deny exact
entry.

Test listing and both invitation forms, an explicit denial, a repeated
operation ID, and a failed callback on the real HTTP route. Use synthetic
state for local tests and verify compatible host support separately. A
missing callback returns `501 UNSUPPORTED_FEATURE`. A malformed decision
returns `500 INVALID_RESULT`. See
the [Lobby entry wire contract](../protocol/room-host-v1.md#optional-nodejs-lobby-entry-authorization)
and the [SDK interface levels](https://github.com/RandSeedOrg/RandseedSDK/blob/main/docs/sdk-interface-levels.md#room-lifecycle-and-game-modes).

## Additional APIs

For the in-game purchase request, receipt, and fulfillment boundary, see the
[in-game purchases guide](./payment.md).

- `PlatformClient` calls the documented room platform virtual hosts.
  `getPlayers()` returns connected players’ game-scoped opaque `playerId` and
  `joinedAt`, plus the optional display-only `displayName`, `avatarUrl`, and
  `isGameCreator` fields. Missing or `null` optional fields are accepted;
  present `null` values remain `null`, while absent fields remain omitted.
  Principal, account, ownership, and all other unlisted metadata are stripped.
  `isGameCreator` is a display hint only and must never be used for authorization
  or privileged actions. See the [online-player profile contract](../protocol/room-host-v1.md#online-player-roster-and-display-profiles).
- `ChaCha20Rng`, `deriveSeed`, and `deriveSeedHex` provide deterministic 20-round
  ChaCha20 simulation randomness (matching `rand_chacha::ChaCha20Rng`) seeded
  from the host-injected 256-bit VRF root seed (`options.randomSeed`), with
  JSON-safe `{ seedHex, stream, wordPos }` cursor snapshots via `getState()` /
  `ChaCha20Rng.fromState()`. `mulberry32` and `mulberry32U32` remain available
  for legacy `options.seed` compatibility.
- Replay helpers validate, execute, and prepare replay data for storage tiers.
- Agent capability and player-specific observation helpers are opt-in.
- Authoritative Agent player-view contracts and host-only projection endpoints
  are available in the SDK source. The Gamecreator Worker connects them to
  per-seat HTTP/WebSocket snapshots in source; action receipts and Skill
  dispatch remain incomplete platform work.

See the [protocol contract](../protocol/room-host-v1.md) and shared
[compatibility fixture](../protocol/fixtures/room-host-v1.json) for the exact
wire format. The Node SDK supports in-game purchases through
`PlatformClient.purchase`; see the [in-game purchases guide](./payment.md).
It does not expose a direct VRF canister client (the trusted room host injects
`options.randomSeed` at match init).

For an existing browser game migration, use
[the multiplayer migration guide](../protocol/ai-multiplayer-migration.md)
and the [Node example](./examples/authoritative-room.mjs).

The Tier B helpers require storage of `match_config_json` and `commands_json`
alongside the replay row, plus a zero-based `input_index` on every input row.
Persist the index from `splitReplayForTierB` and return all indexed rows to
`assembleReplayFromTierB`; it preserves the original order of inputs sharing a
tick and rejects missing or duplicate indexes. The existing GameArchive Tier B
schema does not yet store these fields; do not write these helper rows to that
schema or assume they can be reconstructed from older archives. Missing fields
are rejected rather than silently dropping data. Replay execution covers ticks
through the last recorded input or command; applications must record their
final tick separately if simulation continues after the last event.

## Developer-initiated room timing diagnostics

`runSerialBenchmark` measures a game-supplied callback serially in the current
Node.js process and returns only `{ sampleCount, p50Ms, p95Ms }`. Choose an
integer sample count from 1 through 100. The helper uses a monotonic clock,
does not log or send telemetry, and propagates callback errors unchanged. It
does not connect to a room, access a host or container, measure browser RTT, or
represent room/action latency. Use only deterministic, non-side-effecting
callbacks with isolated fixture state; never repeat real room mutations. See
the [room sync performance guide](../protocol/room-sync-performance.md) for
the Sandbox/Private Preview workflow and browser-side timing distinctions.
