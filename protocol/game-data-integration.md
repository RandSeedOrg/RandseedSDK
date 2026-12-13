# Game data integration

Use this guide only when the game needs game-owned persistent data, events, or
reports. Identify the game's own requirements, schema, retention, privacy,
environment, and deployed SDK/host capabilities first. The game defines its
data and metrics; do not copy another game's schema or hardcode its reports.

## Game-owned documents

The Node.js and Rust Server SDK sources provide `platform.data` for explicitly
authored, schema-bound JSON documents shared across rooms and runtime releases
within one game and full environment. This is a trusted room-server API, not a
browser API. The host derives scope from verified room admission; a game must
not supply its own scope. Confirm that the resolved SDK and target host support
the capability and that the deployment owner has enabled it; a source method
or configuration alone does not establish availability.

Register a compatible schema, then use supported reads, writes, paginated
queries, and bounded aggregates. Choose indexes from the game's actual queries.
Schema changes are additive; retain old fields and types for older writers.
Check the [Game Data v1 protocol](./game-data-v1.md) for exact query shapes,
limits, compatibility rules, errors, and recovery. The [Node guide](../node/README.md#explicit-game-owned-data-game-data-protocol-v1)
and [Rust guide](../rust/randseed-game-sdk/README.md#explicit-game-owned-data-game-data-protocol-v1)
show language-specific interfaces.

Room snapshots, room SQL/KV, Result Units, and document records are different
stores. Data is forward-only: no old snapshots, results, replay, or other
historical data is automatically imported. A document write is not atomic
with a Room transition and is not a durable transition outbox. Do not claim
exact committed-transition mirroring or a public leaderboard.

Writes use revisions and idempotency keys. A failed read is not a missing
record. On a revision conflict, reread and reconcile the original intent.
For an unknown write outcome, follow the protocol's receipt-retention and
identical-request rules; do not blindly retry or assume the write failed.
Do not store secrets, private player snapshots, profiles, principals, identity
linkage, or client-reported ranking claims.

## Required persistence check

Apply this check when the game uses `platform.data` or promises data that
survives restarts and releases, such as player progression, inventory, or
all-time rankings. Identify that need from the game rules and user flows even
if the code has no storage calls. Verify the actual game-level durable path.
Mark the check `N/A` with a reason when neither condition applies.

1. For `platform.data`, have the deployment owner confirm that the target
   host has `GAME_DATA_STORE_ENABLED=true`. Confirm the resolved SDK and
   deployed host support the API. Settings in the game container, SDK exports,
   and local preflight results leave target-host persistence `UNVERIFIED`.
2. In an authorized, disposable target environment, register a compatible
   schema for `platform.data`. Write a synthetic record through the game's
   normal durable path and capture its write receipt. Read the record back
   using its stable key. With `platform.data`, use the same collection and
   verify the stored value against the write and the revision against the
   receipt.
3. Restart the container and reread the record. Create a new room under an
   authorized newer runtime release for the same game and full deployment
   and execution environment.
   Read the same record again and verify its key, value, and revision before
   any game code overwrites it. For isolation, verify that a separate game and
   a separate execution environment cannot read that record through their own
   normal paths. Only use game and environment scopes you are authorized to test.
4. Exercise the disabled and unavailable cases with a test double or an
   authorized disposable host. Gamecreator returns HTTP 503
   `GAME_DATA_DISABLED` when the gate is off. For this response, stop the
   affected operation and surface the configuration issue to the operator.
   Treat it as nonretryable until the host configuration is fixed. Verify
   that startup reports failure if it requires the store, and that later
   storage-dependent actions report failure without claiming a durable save
   or treating a failed read as a missing record.

Record `FAIL` when an applicable durable path is missing, the host is known
to have the gate off, the game silently falls back to memory or room-local
state, or the data is lost in the check. A game that falls back to memory
can appear to save successfully and lose those writes on container restart.
Room-local records also may not follow the game to a new runtime release.
Record `UNVERIFIED` when the target evidence is unavailable. Either result
blocks acceptance for a required capability. See
[interface priorities](./sdk-integration-self-check-prompt.md#interface-priorities).

## Events and reports

Game-authored event definitions, event ingestion, report projections, Owner
reads, and DataPlugin are separate capabilities, not consequences of enabling
the document store. The game defines its event fields, dimensions, and metrics.
Confirm the resolved SDK and deployed environment support each requested
capability and its authorization; do not invent methods or assume SDK source
on another branch is released. Check the resolved SDK's documentation and the
target deployment's documented event and report support.
Do not assume historical backfill or that a document write creates a report.
When support or deployment evidence is missing, report `UNVERIFIED` rather
than claiming availability.

## Verify

- Test the game's schema and supported query shapes, including pagination and
  compatible schema evolution.
- Test isolated game/environment scope, revision conflicts, tombstones, and
  identical idempotent retry after an unknown outcome where applicable.
- Verify that requested reports use explicitly authored events and supported
  definitions, preserve privacy, and report missing or incomplete data honestly.
- Run the game's focused tests. Verify deployed capabilities only through
  authorized interfaces; distinguish local tests from Sandbox evidence and
  mark unavailable checks `UNVERIFIED`.
