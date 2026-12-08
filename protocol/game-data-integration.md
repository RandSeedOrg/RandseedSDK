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

## Events and reports

Game-authored event definitions, event ingestion, report projections, Owner
reads, and DataPlugin are separate capabilities, not consequences of enabling
the document store. The game defines its event fields, dimensions, and metrics.
Confirm the resolved SDK and deployed environment support each requested
capability and its authorization; do not invent methods or assume SDK source
on another branch is released. Consult the current
[Gamecreator data guide](https://github.com/RandSeedOrg/Gamecreator/blob/dev/docs/guides/game-owned-persistent-data.md)
and its linked event/report contract for rollout requirements and limitations.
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
