# Room payment fulfillment v1

An enabled Room host delivers a completed order through the existing trusted
`GameCommand` contract. This works through `POST /onCommand` or the equivalent
command path on the Room session stream. A game that offers purchases must
handle fulfillment and persist the resulting entitlement and event identity.

The command has `type: "PAYMENT_FULFILLED"`,
`issuer: "PLATFORM_PAYMENT_OUTBOX"`, and a positive safe-integer `timestamp`
in Unix milliseconds. Trust the authenticated host command channel and apply
the checks below. The issuer string only identifies this protocol command.
Player inputs and browser events are outside this channel.

The [synthetic command fixture](https://github.com/RandSeedOrg/RandseedSDK/blob/main/rust/randseed-game-sdk/tests/fixtures/payment-fulfillment-v1.json)
contains the complete envelope. The `data` object has these required fields.

| Field | Wire value |
| --- | --- |
| `eventId` | Stable UUID string and the durable idempotency key. Preserve exact bytes on every delivery. |
| `orderId` | Order UUID string. In v1 it is byte-for-byte equal to `eventId`. |
| `gameId`, `roomId` | Original platform-bound game and Room identifiers. Each is nonblank, at most 128 UTF-8 bytes, and has no control characters. |
| `userId` | Original Room-scoped player identifier with the same bounds. The wire carries no Account Principal. |
| `sku` | Game-authored item ID, at most 128 ASCII characters. Starts with an alphanumeric character. The remaining characters can include `.`, `_`, `:`, and `-`. |
| `itemName` | Frozen, nonblank display name of at most 160 Unicode characters, with no control characters. |
| `currency` | `gcoin` or `bonus`. |
| `amount` | Positive decimal uint64 string in six-decimal atomic units with no leading zeroes. Keep it as a string. |
| `timestamp` | Purchase completion time captured by the fulfillment outbox in Unix milliseconds, a positive safe integer. |

The v1 payload contains only these fields. The SDK checks the command
and payload timestamps separately. Preserve the event identity even if the
command is delivered later than the payment completed.

## Apply one grant for the original purchase

1. Persist the server-authorized intent before submitting the payment. Bind the
   stable request UUID, the game and Room, the Room-scoped player, the product,
   and its frozen currency and price. Retry uncertainty with the same UUID and
   purchase fields.
2. Decode the trusted `PAYMENT_FULFILLED` command and look up the durable intent
   by order ID. Verify the active game and frozen, Room-scoped intent. Withhold
   the grant and reconcile any missing or conflicting binding. A historical
   receipt alone cannot authorize a grant.
3. In one durable transaction, compare the event ID against the recorded
   fulfillment and apply the authorized inventory change alongside the event
   record. If the same event has already been applied, return the committed
   state and leave inventory at the recorded quantity. Conflicting reuse of the
   ID requires reconciliation.
4. On a compatible host, use the [durable grant](./payment-grant-v1.md) method
   to commit the inventory and platform proof together. A command response
   reports game state. Platform completion requires the committed grant proof
   and can proceed after Room closure without a connected player. On restart
   or an uncertain commit, read durable state and resume the original order.

Some games bind an item purchase to a particular match or hand. Save that
binding with the original intent and enforce it when applying the command.
The command identifies the game, original Room, player, order, and event.
The host checks the original Room before dispatch. The current host uses an
opaque Durable Object ID as `roomId`, which Server SDK `MatchConfig` does not
expose. Compare it only when a trusted host context supplies an ID in the
same namespace. Use the authenticated Room callback and stored intent for
Room binding. Match IDs, public Room identifiers and browser input are
independent of this host identity. The command's timestamps carry payment and
delivery timing. The game supplies any
match-level binding and decides which unresolved orders need reconciliation.

`PROCESSING` and `POSTED` purchase responses report payment state. The optional
browser `item_granted` notification can inform the purchasing player's UI.
Read the game's authoritative inventory to show the applied entitlement.

The Node `decodePaymentFulfilledCommand` and Rust
`decode_payment_fulfilled_command` helpers are optional. They return the typed
payload for a valid command, `undefined` or `Ok(None)` for other command types,
and `INVALID_REQUEST` or `SdkError::Validation` for malformed fulfillment.
They validate wire shape. The game implements intent verification,
storage, idempotency, and recovery. Custom handlers must provide the same
checks. Confirm support on the target Room host before enabling purchases.

See the [Node purchase guide](../node/payment.md) for an application example
and the [Room host v1 contract](./room-host-v1.md) for the existing callback
and response shapes.
