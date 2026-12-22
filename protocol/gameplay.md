# Choose a Room gameplay mode

| What the player does | Mode |
| --- | --- |
| Play an online board game. An unchanged legal move can still be valid after the host advances a tick. | `state-based` |
| Steer a kart. A fresh direction replaces obsolete movement. | `real-time` |
| Move through a room and collect an item. Movement expires quickly and collection has its own preconditions. | `hybrid` |

Choose by what becomes obsolete when input is delayed. Room allocation, player
counts, tick cadence, and stream durability are separate decisions. The same
mode can serve a single player or a group. Room Observation v2 remains an
independent browser setting for hosts that require it.

## Choose how players enter a room

Set `room.allocationPolicy` in `randseed.fullstack.json`. Workflow v19 defaults
to `open` for Open Room. Choose `matchmaking` when the game calls for match-based
grouping. Either allocation policy supports all three gameplay declarations.
A shared chess lobby, a matchmade chess duel, and a table game can each use
`state-based` if their actions depend on a still-valid game state.

Decide when to start admission separately. A shared play space can call
`RoomClient.connect()` once the player is authorized if automatic entry is
intended. A lobby with a Play button, table choice, or duel invitation should
call `connect()` after that choice. `warm()` only prepares capacity.
Enable gameplay input after the current connection and its first fresh
authorized snapshot are ready.

Configure Room Observation on the browser `RoomClient` for the verified Play
host. Choose Guard v2 for supported state-based actions. Verify admission and
gameplay separately in the target Preview. See the [Room quality guide](quality/README.md).

## Declare the mode once

Place one `randseed.gameplay.json` at the game root. Keep it a regular file of
at most 16 KiB. Your game can import the same JSON in the browser and server.
The CLI reads it during preflight. Omit the file to keep an existing
integration's behavior.

```json
{"gameplayMode":"state-based","actions":["move","join_seat"]}
```

```json
{"gameplayMode":"real-time"}
```

```json
{"gameplayMode":"hybrid","actions":{"state-based":["interact"],"real-time":["steer"]}}
```

Each declared list must contain 1–64 unique lowercase ASCII names. Each name
has 1–64 letters, digits, or underscores. Hybrid lists must be disjoint.
Pure real-time accepts any valid name. Use only the keys shown for your mode.

Migrate only the gameplay intents you select. Route unrelated actions through
their existing handlers. Keep claim, purchase, and fulfillment payloads and
authoritative checks intact, including their identifiers, guards, idempotency,
and receipts. Follow the [purchase contract](../node/payment.md) for stable
`requestId` and separate fulfillment deduplication. Reconcile uncertain
writes using their existing contract.

The profile helpers validate the actions you route to them. A listed mode
rejects undeclared action names. Before adopting a profile on a server with
existing guarded actions, review the complete manifest and affected handlers.
Keep the existing admission policy until that migration is verified. The
manifest check compares the declared state-based list exactly.

## Build the input and check it on the server

The first release candidates with these helpers are Browser SDK `0.18.0` and
CLI `0.2.0`, plus a reviewed Server SDK Git revision that exports the helpers.
Verify release availability, the installed exports, and the target Play host.
If a prerequisite is unavailable, record it as unverified and keep the
existing verified integration. The candidate version numbers identify the
compatibility threshold.

The TypeScript snippets assume a bundler that supports JSON imports. In
native Node ESM, import JSON with `with { type: "json" }` or parse it explicitly.

For a board game, use the state-based JSON above. Call the browser helper
after Room connection and a fresh authorized snapshot. The game exposes
`moveGuard` in the current player's view.

```ts
import { createGameplayAction } from "@randseed/game-sdk";
import gameplay from "./randseed.gameplay.json";

const action = createGameplayAction(gameplay, "move", { type: "move", uci }, view.moveGuard);
const receipt = await room.sendAction(action);
if (receipt.status === "applied") confirmMove(receipt.actionId);
else showMoveStatus(receipt.status);
```

The builder preserves the game's fields and adds `data.action` and, for
declared state-based actions, `data.actionGuard`. Both fields are reserved.
A guard is an opaque token of 1–128 ASCII letters, digits, or `._:-`.
Compute the token from authoritative preconditions. A turn guard can bind
the match, board position, turn, and seat. Those can stay the same while a
clock-only tick advances.

Node can spread the helper result into the complete manifest. In a move
handler, use the action name the reducer actually dispatched and compute
the expected guard from current server state, even at the current tick.

```ts
import { gameplayManifest, matchesGameplayAction } from "@randseed/server-sdk";
import gameplay from "./randseed.gameplay.json";

export const manifest = () => ({ ...baseManifest, ...gameplayManifest(gameplay) });

function acceptsMove(ctx, state, input) {
  if (state.deadlineMs !== undefined &&
      (ctx.serverTimeMs === undefined || ctx.serverTimeMs >= state.deadlineMs)) return false;
  const expected = currentMoveGuard(state, input.playerId);
  return matchesGameplayAction(gameplay, "move", input.data, expected);
}
```

The game defines `baseManifest`, `currentMoveGuard`, and `deadlineMs`.
Call `acceptsMove` from the move handler. Verify the authenticated player,
legal move, and active match, and advance authoritative expiry before applying
the move. Report `applied` or `rejected` for the same action ID. HTTP `202`
confirms queuing. Keep the action pending and wait for a matching authoritative
`applied` receipt before treating it as complete. Ignore receipts for other
actions. On rejection, clear pending and show the result. On timeout, release
the pending UI and retain the action ID while reconciling the unknown outcome
with authoritative state or receipts. Never blindly replay it.

In Rust, parse the same JSON with `GameplayProfile::parse`. In the existing
`GameServer` or `TypedGameServer` implementation, return the stored profile's
guarded action names:

```rust
fn guarded_human_actions_v2(&self) -> Option<&[String]> {
    self.gameplay.guarded_human_actions_v2()
}
```

Call `matches_gameplay_action` with the actual dispatch name, incoming JSON,
and independently computed guard.

For continuous movement, use the browser SDK's existing real-time input path.
The builder requires the guard to be absent for real-time actions. Hybrid
games use the appropriate path for each action. Verify Guard v2 support on
the target host before enabling the opt-in. A versionless guarded manifest
still uses the legacy one-tick allowance for recognized guarded input.

## Check the game you will ship

Run `randseed preflight --read-only` for declaration and local source checks.
Run `randseed preflight` on trusted committed code for selected evidence.
To try all three modes offline, copy the [runnable example](./quality/examples/gameplay.mjs)
and [shared fixtures](./gameplay-cases.json) into a test project at their
original relative paths. Install the reviewed browser and Server SDKs there,
then run `node protocol/quality/examples/gameplay.mjs`. The sample leaves the
game's integration and target host unverified.

A declaration alone leaves gameplay unverified. In `randseed.quality.json`,
select the clock scenario:

```json
{"version":1,"capabilities":[],"scenarios":["clock"]}
```

In `test/randseed/clock.test.mjs`, call your game-bound harness. The example
uses `runGameClockScenario` to get the complete valid Room manifest, capture
inputs from the browser implementation, and test a late move on the server.

```js
import { runGameClockScenario } from "./clock-harness.mjs";

export default async function ({ assert, gameplay }) {
  const { actualManifest, captures, lateMove } = await runGameClockScenario();
  gameplay.checkManifest(actualManifest);
  for (const { name, data, expectedGuard } of captures) {
    gameplay.checkAction(name, data, expectedGuard);
  }
  assert.equal(lateMove.status, "rejected");
}
```

Capture one accepted envelope per declared action, or one for pure real-time.
The evidence callbacks latch any mismatch. Test changed turns, missing or
stale guards, expired deadlines, and uncertain outcomes in the game harness
and use counted assertions on the results. See the [quality guide](./quality/README.md).
Assert that queuing and an unrelated action ID leave the submitted action
pending, a matching applied receipt completes it, and rejection or timeout
releases the pending UI. Check that a rejected action has no game effects
and that timeout recovery reconciles the original ID without replaying it.
`SOURCE_ROOM_GUARDED_ACTION_REVIEW` highlights some direct Room SDK sends
that may be missing `data.action` or `data.actionGuard`. Verify each hint in
the actual game-bound tests.

If the SDK reports an explicit stale tick before queuing, follow the existing
reconciliation policy. A newer snapshot, unchanged authoritative guard, and
same room, match, and player are prerequisites for any deliberate retry.
Confirm the target host, served bundle, and real room behavior separately in
authorized Preview.

In a supported Guard v2 Preview, verify a synthetic named action at least
two ticks late against unchanged, unexpired state and check its matching
receipt. Changed state or expiry must reject without effects, and a future
tick must not be admitted. A 409 alone cannot identify the cause.

Lobby presence and profiles are independent capabilities. Use available
authorized surfaces, handle missing fields and revocation, and allocate Room
seats only for a gameplay flow.

See the [Room Host protocol](./room-host-v1.md#snapshot-tick-execution-tick-and-action-outcome)
and [Gamecreator Room SDK guide](https://github.com/RandSeedOrg/Gamecreator/blob/dev/docs/guides/game-room-sdk.md).
