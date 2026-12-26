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
    "collection": "inventory",
    "id": "$playerId",
    "path": ["quantity"]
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
- `inventory.collection`, `inventory.id`, and `inventory.path` locate
  the actual stored nonnegative integer quantity. The `id` and path
  members can use `$playerId` or `$itemId` for the exact keys. Define a
  projection for the selected product in your flat Game Data record.
  A missing quantity starts at zero. The CLI reads the record and grant
  proof independently.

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
    intents: storage,
    grantData: platform.data,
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

The injected `storage.read(key)` and `storage.update(key, apply)` support
test-local purchase intents. Use your production service's normal intent
storage contract. Bind `grantData.get` and `grantData.commitPaymentGrant`
to Game Data for the actual inventory. The CLI emulator preregisters the
synthetic paid event, enforces matching recipient-owned flat records, and
commits the inventory and its proof together. Let the game use its actual
grant logic. Preflight independently observes proof and quantity. It opens
a fresh handler instance over the same records to exercise recovery.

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
| Recovery | A failed inventory write leaves no partial grant. Recreating the handlers and replaying can apply the valid command exactly once. A committed grant with a lost response returns the original proof on replay. |
| Persistence | Recreating the handlers over the original records preserves the quantity and prevents another grant. A separate paid order can still apply its own grant. |

Run full preflight from your game checkout after reviewing the game and
committing the fixture and any supporting changes.

```sh
npx --yes @randseed/cli@latest preflight --json
```

Use a CLI release with payment evidence support. A read-only invocation
does not run the verifier. A missing payment scenario, unresolved
production binding, unsupported runtime or unobserved transport remains
`UNVERIFIED`. A legacy `inventory.key` / `path` binding can expose broken
purchase behavior. It stays `UNVERIFIED` without the independently observed
grant path. When an executable probe observes a broken expectation, its
failure includes a bounded `paymentCase` and specific next steps.

The runner uses synthetic receipts, commands and a local emulator. A
local pass covers the tested handler and inventory effect. Verify compatible
host support, a durable committed receipt and inventory readback separately.
For inventory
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
Bind the gate through `GameDataClient::commit_payment_grant` on the production
handler. Replay the matching command and a mismatching order through the
existing router, restart the handlers over the same records, and inspect the
durable grant receipt and inventory. Include the failure, cancellation, pending and
retry fixtures in the table. Run the new test with your project's Rust
test command, for example `cargo test --locked --test payment_fulfillment`
if that is your test target. Report the native evidence separately from
the CLI result.
