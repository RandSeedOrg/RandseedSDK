# Local Room Server preflight

Run your own disposable server or unpacked runtime artifact without credentials,
external writes, or real player data. Start its normal entrypoint on a dedicated
loopback port. Use Node.js 20+ for the CLI and export the same
`RANDSEED_GAME_ID` and `PORT` in both terminals.

```sh
export RANDSEED_GAME_ID=local-game PORT=8080
./node_modules/.bin/randseed-room doctor
./node_modules/.bin/randseed-room validate
./node_modules/.bin/randseed-room integration
```

From an SDK checkout after `npm ci`, use `node node/bin/room-check.mjs` in place
of the installed binary. `doctor` checks local health and identity. `validate`
also checks the actual manifest. Both commands only send GET requests. New
private games must declare `activeRosterVersion: 1` to pass readiness.
Public manifests follow the ordinary [Room Host v1 contract](./room-host-v1.md).

`integration` initializes a fresh synthetic match, ticks without input, validates
`/isGameOver` after each tick, and drives Leave through the final seat. Public
tick and Leave requests omit `players`. For private games it rejoins an
assigned seat, checks exact post-event view keys, and ticks the empty room with
`players: []` and `playerViews: {}`. The optional `PREFLIGHT_PLAYERS` JSON array
defaults to `["seat-a","seat-b"]` and must fit the manifest's bounds.
`PREFLIGHT_OPTIONS` is a JSON object and defaults to `{}`. Supply synthetic
values required by the game. A game that needs inputs at startup requires a
separate legal synthetic scenario.

The CLI reports local evidence and leaves the target host `UNVERIFIED`.

<details>
<summary>Standalone historical fixture and older-host diagnostic</summary>

**Local check only.** This standalone fixture covers the original callback
sequence. Use the CLI above to check game-over results, rejoin, and the empty tick.
Gamecreator commit `b303eb32` omits the active roster from private HTTP ticks.
Treat that host path as a release blocker. Assigned seats are reservations.
The active roster is trusted runtime membership after each Join or Leave.

Run your own disposable server or unpacked runtime artifact without credentials,
external writes, or real player data. Start its normal entrypoint on a dedicated
port with `RANDSEED_GAME_ID=local-game` (or another valid local ID). In the test
terminal use Node.js 20+ and export the same `RANDSEED_GAME_ID` and `PORT`.

`PREFLIGHT_PLAYERS` accepts a JSON array of distinct synthetic seat IDs meeting the
manifest bounds (default `["seat-a","seat-b"]`). `PREFLIGHT_OPTIONS` accepts a JSON
object (default `{}`), including any required synthetic seed. The probe uses a fresh
match ID and an idle tick. Set `PREFLIGHT_LEAVE=0` for a public game whose
integration skips Leave. Private games require the final-seat check.

To reproduce the known private HTTP mismatch, start a disposable official
private SDK example and set the diagnostic mode before running the block with
`export PREFLIGHT_HOST_SHAPE=gamecreator-b303eb32`. The official SDKs reject
the missing roster with `400 WRONG_ROSTER`. An adapter can accept it and still
leave release blocked. Restore the default with `unset PREFLIGHT_HOST_SHAPE`.

```sh
node --input-type=module <<'NODE'
import { randomUUID } from "node:crypto";

const hostShape = process.env.PREFLIGHT_HOST_SHAPE ?? "protocol";
const gamecreatorShape = hostShape === "gamecreator-b303eb32";
let stage = "configuration";
let reason = "request or JSON decoding failed";
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
function requireCheck(ok, message) {
  if (ok) return;
  reason = message;
  throw new Error();
}

try {
  requireCheck(hostShape === "protocol" || gamecreatorShape, "invalid PREFLIGHT_HOST_SHAPE");
  const { RANDSEED_GAME_ID: gameId, PORT = "8080", PREFLIGHT_LEAVE: leave = "1" } = process.env;
  const players = JSON.parse(process.env.PREFLIGHT_PLAYERS ?? '["seat-a","seat-b"]');
  const options = JSON.parse(process.env.PREFLIGHT_OPTIONS ?? "{}");
  requireCheck(typeof gameId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(gameId), "set a valid local RANDSEED_GAME_ID");
  requireCheck(/^\d+$/.test(PORT) && Number(PORT) > 0 && Number(PORT) <= 65535, "invalid port");
  requireCheck(Array.isArray(players) && players.length >= 1 && players.length <= 100 &&
    players.every(id => typeof id === "string" && id.trim()) &&
    new Set(players).size === players.length, "invalid fixture roster");
  requireCheck(object(options) && ["0", "1"].includes(leave), "invalid fixture options or Leave flag");

  const signal = AbortSignal.timeout(15_000);
  async function call(route, body) {
    stage = route;
    const request = body === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    };
    const response = await fetch(`http://127.0.0.1:${Number(PORT)}${route}`, {
      ...request, signal, redirect: "error",
    });
    if (gamecreatorShape && route === "/tick") {
      const rejected = response.status === 400 &&
        (await response.json().catch(() => null))?.code === "WRONG_ROSTER";
      requireCheck(false, rejected ? "HTTP 400 WRONG_ROSTER, active players omitted"
        : `HTTP ${response.status}, active players omitted`);
    }
    requireCheck(response.status === 200, `HTTP ${response.status}`);
    const result = await response.json();
    requireCheck(object(result), "expected a JSON object");
    return result;
  }

  const health = await call("/health");
  requireCheck(health.status === "ok" && health.gameId === gameId, "health identity mismatch");

  const manifest = await call("/manifest");
  const isPrivate = manifest.playerViewMode === "private";
  requireCheck(!gamecreatorShape || isPrivate, "host shape diagnostic requires a private manifest");
  requireCheck(gamecreatorShape || !isPrivate || manifest.activeRosterVersion === 1,
    "private readiness requires activeRosterVersion: 1");
  const schema = manifest.playerViewSchemaVersion;
  requireCheck(isPrivate ? schema === undefined || schema === 1
    : manifest.playerViewMode === undefined && schema === undefined, "invalid view declaration");
  requireCheck(Number.isInteger(manifest.minPlayers) && manifest.minPlayers >= 1 &&
    Number.isInteger(manifest.maxPlayers) && manifest.maxPlayers <= 100, "invalid manifest seat limits");
  requireCheck(players.length >= manifest.minPlayers && players.length <= manifest.maxPlayers,
    "fixture roster is outside manifest bounds");
  requireCheck(Number.isFinite(manifest.tickRateHz) && manifest.tickRateHz >= 1 && manifest.tickRateHz <= 60, "invalid tick rate");
  requireCheck(!isPrivate || leave === "1", "private mode requires the Leave check");

  async function transition(route, body, roster) {
    const result = await call(route, body);
    requireCheck(Object.hasOwn(result, "state"), "missing state");
    if (isPrivate || Object.hasOwn(result, "playerViews")) {
      const views = result.playerViews;
      requireCheck(object(views) && Object.keys(views).length === roster.length &&
        roster.every(id => Object.hasOwn(views, id)), "view keys differ from active roster");
    }
    return result.state;
  }

  const tickRateHz = manifest.tickRateHz;
  let state = await transition("/init", {
    matchId: randomUUID(), gameId, players, matchSeq: 1, options, tickRateHz,
  }, players);
  const ctx = { tick: 1, inputs: [], elapsedSeconds: 1 / tickRateHz };
  if (gamecreatorShape) await call("/tick", { ctx, state });
  state = await transition("/tick", { ctx, state, players }, players);
  if (leave === "1") {
    for (const [index, playerId] of players.entries()) {
      const remaining = players.slice(index + 1);
      state = await transition("/onPlayerLeave", { playerId, state, players: remaining }, remaining);
    }
  }
  const leaveResult = leave === "1" ? "through final seat" : "N/A";
  const viewMode = isPrivate ? "private" : "public";
  console.log(`PASS local historical ${viewMode} fixture (health, manifest, init, tick, Leave ${leaveResult}). Target host UNVERIFIED.`);
} catch {
  const status = gamecreatorShape && stage === "/tick" ? "BLOCKED" : "FAIL";
  console.error(`${status} local ${stage} (${reason}). Target host UNVERIFIED.`);
  process.exitCode = 1;
}
NODE
```

The check follows the [Room Host v1 contract](./room-host-v1.md). It reports
only the failed stage and a safe reason. A passing private Leave through the
last seat means the game accepted `players: []` and returned `playerViews: {}`.
For a game that does not support an idle tick at startup, adapt the tick
inputs to a legal synthetic scenario and verify the expected state change.
Use separate fixtures or authorized Preview for game actions, Join, recovery,
and inspection of each recipient's view contents.

</details>

In authorized target Preview, verify the final artifact and health identity,
manifest, first usable browser snapshot, reconnect, and each critical action's
authoritative result. Verify that the host sends the actual active roster on
private HTTP callbacks and routes only each authenticated recipient's view.
A host that omits a required roster or sends the assigned roster in its place
blocks release. If using Stream, verify
[hydration and replay](./session-stream-v1.md#hydration-and-recovery), including
the final empty private checkpoint. Reconcile a pending or uncertain action
using its authoritative result before retrying.

## SDK checkout checks

Run these from the SDK repository root. They exercise the SDK checkout and its
examples. Use the CLI above separately for your own game's runtime.

- On Node.js 22.4+ or 24, the built-in WebSocket is available by default. Run
  `npm ci && npm run sdk:preflight`. Start the example with
  `RANDSEED_GAME_ID=local-game PORT=8080 node node/examples/authoritative-room.mjs`.
- Rust tests: `cargo fmt --all --check && cargo test --workspace --locked`.
  To start the private example, run
  `RANDSEED_GAME_ID=local-game PORT=8080 cargo run --locked -p randseed-game-sdk --example authoritative_room`.
