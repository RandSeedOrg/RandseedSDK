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

## Apply trusted fulfillment to durable inventory

Register your handler on the authenticated host command path. The optional
`decodePaymentFulfilledCommand` helper checks the
[v1 envelope and payload](../protocol/payment-fulfillment-v1.md). A malformed
fulfillment throws `INVALID_REQUEST`. Other commands continue through your
game's existing command handler.

```js
import { decodePaymentFulfilledCommand } from "@randseed/server-sdk";

async function onCommand(command, state) {
  const event = decodePaymentFulfilledCommand(command);
  if (!event) return handleOtherCommand(command, state);

  const intent = await readPurchaseIntent(event.orderId);
  verifyOriginalIntent(intent, event, trustedContext);
  const id = intent.inventoryId;
  const previous = await platform.data.get("inventory", id);
  const quantity = (previous?.value?.quantity ?? 0) + intent.grantUnits;
  await platform.data.commitPaymentGrant({
    payment: event,
    mutations: [{ op: "put", collection: "inventory", id,
      expectedRevision: previous?.revision ?? 0,
      value: { userId: intent.playerId, itemId: intent.itemId, quantity } }],
  });
  return { state: projectInventory(state, await platform.data.get("inventory", id)) };
}
```

Use your game's existing durable intent storage, authenticated callback
context, and inventory projection. Register the `inventory` schema with its
flat scalar fields. Persist the Room-scoped authorized intent before
calling `purchase`. Verify the active game, intended player, SKU, item name,
currency, and exact atomic amount against that frozen record. The host
validates the original Room. `MatchConfig` does not expose the host's
Durable Object ID. Compare the command's `roomId` only if trusted context
supplies an ID in that same namespace. If your item is tied to a match or
hand, also check the saved match binding. Withhold the grant and reconcile
missing or conflicting records.

`commitPaymentGrant` requires a compatible enabled host. It commits the
game-owned asset update and platform proof together and returns the original
receipt on authorized replay. If the outcome is uncertain or the host rejects
the protocol, keep the original event and intent for reconciliation. There is
no automatic retry. Use game inventory for authoritative UI state. Player
presence and UI delivery are independent of [durable grant completion](../protocol/payment-grant-v1.md).

## Purchase errors and player feedback

The platform owns purchase error codes. Codes are stable, open-ended strings;
the SDK preserves recognized uppercase codes, including codes added by newer
hosts. For failed HTTP responses, `PlatformPurchaseError` exposes
`httpStatus`, `code`, and `userMessage`. The SDK maps the platform error
envelope's `message` (or explicit `userMessage`) to `userMessage`; it does not
expose the envelope's `error` field. A valid business-result response may also
include `code` and `userMessage`, for example a definitive
`DECLINED_NO_DEBIT` result. `retryable` indicates that retrying the exact same
request ID and product fields may succeed; it never authorizes creating a new
request ID.

If the platform does not provide a safe display message, the SDK fills
`userMessage` from the shared [in-game purchase message mapping](../protocol/in-game-purchase-messages-v1.md).
Defaults cover `PROCESSING`, `POSTED`, `DECLINED_NO_DEBIT`, `TIMED_OUT`,
`PAYMENT_RESULT_UNRESOLVED`, `ACCOUNT_ASSOCIATION_CONFLICT`, and the platform's
known purchase error codes. Unknown statuses and HTTP errors receive
conservative fallback copy. The top-level success-envelope `message` is not
used for receipts because it may be a generic operation-success message.

Games may display `userMessage` directly or use `code` to select localized
copy. Do not treat arbitrary provider or transport error text as a user
message. In particular, the SDK only uses its insufficient-balance copy when
both `status` is `DECLINED_NO_DEBIT` and `code` is `INSUFFICIENT_BALANCE`.

The server SDK does not provide an iframe toast or account-balance API. The
game server can relay only the purchase result fields needed by its own client
protocol to the purchasing player, using the existing private room message:

```js
import { PlatformPurchaseError } from "@randseed/server-sdk";

async function sendPurchaseFeedback(platform, playerId, request) {
  try {
    const result = await platform.purchase(request);
    await platform.send(playerId, {
      type: "purchase.feedback",
      requestId: result.requestId,
      status: result.status,
      code: result.code,
      userMessage: result.userMessage,
    });
  } catch (error) {
    if (!(error instanceof PlatformPurchaseError)) throw error;
    await platform.send(playerId, {
      type: "purchase.feedback",
      requestId: request.requestId,
      code: error.code,
      userMessage: error.userMessage,
    });
  }
}
```

`purchase.feedback` is an example game-owned message, not a platform wire
event. Send it privately to the matching player; do not broadcast another
player's payment result. The iframe can render `userMessage` as a toast and
use `code` for localized presentation. Do not send account credentials,
Principal values, raw provider errors, or wallet balances to the iframe.

A non-success HTTP response or transport error is not by itself proof that no
debit occurred. If the result is uncertain, reconcile by retrying the same
request ID and identical product fields; never create a new request ID merely
because the client did not receive a response. Shell confirmation and balance
synchronization are not part of this server purchase flow.
