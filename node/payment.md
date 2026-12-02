# In-game purchases

The Node.js Server SDK exposes `PlatformClient.purchase` for trusted
server-authored purchases in the current room:

```js
const receipt = await platform.purchase({
  requestId: "9d04c330-532d-4c44-92f8-07e5f426aa70",
  playerId: "room-scoped-player-id",
  itemId: "health-potion",
  name: "Health Potion",
  currency: "gcoin",
  amountAtomic: "250000",
});
```

`currency` is `gcoin` or `bonus`. `amountAtomic` is a canonical positive
uint64 decimal string in six-decimal atomic units: `"250000"` is 0.25 units.
Keep the string form; do not convert it to a floating-point number.

Use one stable UUID `requestId` for every retry of the same intended purchase,
with identical product fields. If a request times out or its outcome is
uncertain, retry with that same ID rather than creating another purchase ID.
The SDK does not retry automatically.

Only the room-scoped `playerId` is supplied by game code. The authenticated
room/Creator path verifies the player and derives game, room, payer, and owner
identity. The request forbids caller-supplied game or room IDs, owner identity,
and any Principal. A `POSTED` receipt may include the public `gameId`; no
Principal is exposed in any SDK response.

The usual result is `{ requestId, status: "PROCESSING" }`. If payment completes
before the response, the result can instead contain a `POSTED` receipt with
the transaction ID, currency, atomic amounts, and creation time. `POSTED`
confirms payment only: it does not grant the item. Item delivery is a separate
fulfillment event from the durable room outbox/acknowledgment flow. Apply the
item only when handling that fulfillment event, and deduplicate its stable
event ID as required by the room protocol.
