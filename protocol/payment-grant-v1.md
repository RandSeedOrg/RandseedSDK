# Durable payment grant v1

An enabled Room host can link an existing [payment fulfillment command](./payment-fulfillment-v1.md)
to a durable update to the game's inventory. On a compatible deployment,
the host issues a grant receipt only after committing both the game-owned
data mutation and its private grant proof in the same Archive transaction.
Player presence and browser notification delivery have no effect on that
receipt or order completion.

## Submit the inventory change

Handle `PAYMENT_FULFILLED` through the authenticated Room command channel.
Compare the frozen order, recipient, and product with the durable authorized
intent. Use the original command's `data` as `payment`, with all ten fields
and their values intact. Preserve the exact `eventId` and `orderId` strings.
Use the existing v1 decoder to read the payment tuple.

The Node `PlatformDataClient.commitPaymentGrant` and Rust
`GameDataClient::commit_payment_grant` methods use `POST /mutate` on the
existing `platform.data` service. The JSON envelope has `protocolVersion: 1`
and a `request` object with exactly `payment` and `mutations`.
The [shared wire fixture](../rust/randseed-game-sdk/tests/fixtures/payment-grant-v1.json)
shows the complete request and response. The `payment` object includes
`eventId`, `orderId`, `gameId`, `roomId`, `userId`, `sku`, `itemName`, `currency`,
`amount`, and `timestamp`. Its original `roomId` is the opaque Room Durable
Object ID, and its `userId` identifies the Room player. The exact UUID
identity, `gcoin` or `bonus` currency, canonical positive uint64 atomic amount
string, and positive safe-integer Unix millisecond timestamp follow the
fulfillment command contract.

The request contains one to 25 unique document puts with the existing
[Game Data compare-and-swap fields](./game-data-v1.md#records-and-writes).
Use the current `expectedRevision` for each target. For each new value and
each prior live document, the document ID or its explicit `userId` must
identify `payment.userId`. An explicit `userId` must match even when the
document ID already matches. For another document ID, declare `userId` in
the game schema and persist the exact Room player identifier in the record.
At least one stored business field beyond `userId` must change. A revision
increase alone cannot earn proof. Game code owns which authorized item or
bundle is applied and supplies the real changes to its game-owned data.

The request omits `idempotencyKey` and outer scope fields. An older host
rejects this request without writing. Surface unsupported or disabled host
errors and keep the grant unresolved. The SDK performs no automatic retry.
Only the signed Room admission supplies the effective game, Room and full
execution environment. IDs inside `payment` are frozen claims to verify
against that admission and the platform's registered paid order.

## Receipt and recovery

The successful envelope returns `data: { eventId, orderId, items }`. Each
entry is `{ collection, id, revision, deleted: false }` for a committed put.
`eventId` and `orderId` match the original command byte for byte.

| Platform state | Event | Result |
| --- | --- | --- |
| No grant | Trusted host registers the exact paid order | The grant becomes registered. Inventory is untouched. |
| Registered | The original Room applies a valid, authorized mutation | The inventory and proof commit atomically. |
| Registered | Scope, ownership, lifecycle, revision, or write validation fails | No grant proof is created. Reconcile the original order. |
| Registered | The host verifies a terminal fault and seals the exact order | The order stays unproven and needs reconciliation. Further grants are blocked. |
| Committed | The original authorized scope replays the exact payment identity | The original receipt is returned with no second inventory write. |
| Committed | The trusted host checks proof after Room closure or a terminal fault | The original proof remains authoritative. |

An authorized repeat returns the original proof even if current revisions
or valid game-side recomputation differ. Reread the game's authoritative
records when a fresh view is needed. If a write response is missing, preserve
the original paid order and recover using its exact identity. A failed request
may follow a successful commit. A definitive revision conflict requires
reading current state and reconciling the same intent before another attempt. An application must
never submit a new purchase to recover a grant for an existing order.

The host can check a committed proof after the player leaves, the original
Room closes or is evicted, or a new game runtime release is activated.
The lookup uses the original immutable identity and trusted environment.
The ordinary Game Data receipt expiry does not expire the grant proof.
The host's lifecycle rules still apply, including evidence retirement when a
game's durable data is permanently purged. A closed Room without verified
proof needs the original order's reconciliation path. Historical delivery
records alone cannot authorize a fresh grant.

`POSTED` is a payment result, and a Room delivery response confirms queue
acceptance. The durable grant receipt governs fulfillment. On compatible
hosts, a successfully completed order can produce optional UI feedback.
Always render actual inventory from the authoritative game records. Use
offline checks to test the game's chosen asset change and retry behavior,
then verify host support and readback separately.
