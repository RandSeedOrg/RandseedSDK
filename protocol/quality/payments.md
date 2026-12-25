# Payment evidence in full preflight

For games that call platform purchases, add `"purchases"` to the version 1
quality plan's capabilities and `"payments"` to its scenarios. Keep any
existing capabilities and scenarios. The `assets` scenario can validate
statistics and other asset behavior. Payment evidence comes from the
dedicated verifier.

Create `test/randseed/payments.test.mjs` with a single `export default`
followed by strict JSON. A final semicolon is optional. The CLI parses this
file as data. It does not import the descriptor or run callbacks from it.

```js
export default {
  "module": "server/payments.mjs",
  "factory": "createPaymentHandlers",
  "inventory": {
    "key": "game-state",
    "path": ["players", "$playerId", "items", "$itemId"]
  },
  "product": {
    "itemId": "health-potion",
    "name": "Health Potion",
    "currency": "gcoin",
    "amountAtomic": "250000"
  },
  "grantUnits": 1
};
```

- `module` and `factory` identify a named export of a loadable production
  server module relative to the repo root. Keep the actual purchase and
  command handlers in its bounded, statically linked local import graph.
  Test-only factories, generated paths, symlinks, and unresolved link
  schemes cannot supply evidence. Use direct, relative ESM imports with
  file extensions so the verifier can follow the production code.
- Choose a real SKU from the existing server-owned catalog and copy its
  frozen name, currency and positive decimal atomic amount into the
  descriptor. The product is an expected offline result. The game still
  authorizes the SKU, eligible player, price and currency on the server.
  The example product is the default if the field is omitted. Set
  `grantUnits` to the positive integer increase expected for the chosen
  SKU, including bundles. The default is one.
- `inventory.key` and `inventory.path` locate the actual stored
  nonnegative integer quantity in the game's inventory representation.
  Use `$playerId` and `$itemId` where the game stores records under
  those exact keys. A missing quantity starts at zero. The CLI reads
  the state through its injected store and does not use a game-reported
  test tally.

## Bind the production handlers

Export the same factory or production service binding used by the running
game. For example, if the live service takes a purchase function and an
inventory store, bind that service to the injected transport and store.

```js
import { openPaymentService } from "./payment-service.mjs";

export function createPaymentHandlers({ platform, storage, scope }) {
  const service = openPaymentService({
    purchase: ({ requestId, playerId, itemId, name, currency, amountAtomic }) =>
      platform.purchase({ requestId, playerId, itemId, name, currency, amountAtomic }),
    inventory: storage,
    actor: { gameId: scope.gameId, playerId: scope.playerId, userId: scope.userId },
  });

  return {
    submit: intent => service.submit(intent),
    retry: intent => service.retry(intent),
    cancel: intent => service.cancel(intent),
    onCommand: command => service.onCommand(command),
  };
}
```

Adapt the binding to the existing server service. The explicit SDK request
fields let preflight recognize this injected production call. Aliased or
indirect patterns can be outside the bounded scan. A recognized call
still has to supply executable handler and inventory evidence. `submit`, `retry` and
`cancel` receive an offline intent with `intentId`, `playerId` and
`itemId`. The game owns the authorization, original stable request UUID,
catalog and storage behavior. `onCommand` receives the actual public
[fulfillment command shape](../payment-fulfillment-v1.md). Its order and
event IDs derive from the request UUID observed by the synthetic transport.

The injected store exposes async `read(key)` and `update(key, apply)`.
The write applies a transformation of a cloned record atomically or
rejects it. Use the game's real inventory and idempotency logic to save
the quantity and processed event ID together. Preflight opens a new
instance of the production handlers over the same store to exercise
rehydration, exact replay and recovery after an injected failed write.

The injected scope is synthetic. In production, the host authenticates
and routes the command to its original Room. Keep the frozen intent
Room-scoped and validate the original order, eligible player, game and
product before granting. Compare the raw command's `roomId` only if your
server already receives a trusted identifier in the same Durable Object
namespace. A Match ID, a visible Room link, a browser-supplied identifier
or the command's issuer text alone cannot establish that trust.

## What the verifier exercises

| Group | Required evidence |
| --- | --- |
| Fulfillment | `POSTED` leaves inventory intact. Only a matching authoritative command grants the exact quantity. A different order, player, game, SKU or amount leaves inventory intact. |
| Rejection | Insufficient balance leaves inventory intact. Cancelling a fresh intent sends no purchase and leaves inventory intact. |
| Retry | A retry after ambiguous transport failure reuses the original request UUID after handler restart. |
| Pending | A processing or in-progress order leaves inventory intact before fulfillment. |
| Duplicate | Replaying a matching event in the same game instance grants once. |
| Recovery | A failed inventory write leaves no partial grant. Recreating the handlers and replaying can apply the valid command exactly once. |
| Persistence | Recreating the handlers over the original records preserves the quantity and prevents another grant. |

Run full preflight from your game checkout after reviewing the game and
committing the fixture and any supporting changes.

```sh
npx --yes @randseed/cli@latest preflight --json
```

Use a CLI release with payment evidence support. A read-only invocation
does not run the verifier. A missing payment scenario, unresolved
production binding, unsupported runtime or unobserved transport remains
`UNVERIFIED`. When an executable probe observes a broken expectation, its
failure includes a bounded `paymentCase` and specific next steps.

The runner uses synthetic receipts, commands and local storage. It does
not verify or execute a real payment, verify deployed delivery, or
establish the durability of a production storage service. For inventory
that must survive game releases, use and verify a trusted game-owned data
store such as the configured [Game Data service](../game-data-v1.md).
Room state and Room-local storage do not establish cross-release inventory
persistence. Run the verifier only on game code and dependencies you trust.

## Native Rust games

Preflight can identify supported production Rust purchase calls. The
automatic payment driver currently loads Node-compatible production
modules and cannot inject the local transport and store into a Rust game
binary. A Rust-only game with no compatible production binding remains
`UNVERIFIED` for automatic payment coverage.

Add native Rust tests against the actual production service and
`/onCommand` route. Use the Server SDK's
[`PlatformClient::with_vhost_map` test pattern](../../rust/randseed-game-sdk/tests/platform_payment.rs)
to route `platform.payments` to a local stub on an ephemeral loopback port.
Save the original generated request UUID in the intended test store.
Replay the matching typed command and a mismatching order through the
existing router, restart the handlers over the same records, and inspect
the persisted inventory. Include the failure, cancellation, pending and
retry fixtures in the table. Run the new test with your project's Rust
test command, for example `cargo test --locked --test payment_fulfillment`
if that is your test target. Report the native evidence separately from
the CLI result.
