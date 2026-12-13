# Local Room Server preflight

Run this against your game's own disposable development server or unpacked
runtime artifact. Use an isolated fixture without production credentials,
external writes, or real player data. Start your normal entrypoint on a
dedicated local port with `RANDSEED_GAME_ID=local-game` (or another valid
local ID). Use Node.js 20 or later to run the check for either server language.

Export the same `RANDSEED_GAME_ID` and `PORT` in the test terminal. Set
`PREFLIGHT_PLAYERS` to a JSON array of distinct synthetic seat IDs meeting your
manifest's min/max (default `["seat-a","seat-b"]`). Set `PREFLIGHT_OPTIONS` to a
JSON object accepted by your game (default `{}`). Include any match options
or synthetic seed fixture your game requires. The probe uses a fresh match ID
and an idle tick with no inputs. For a public game whose integration does not
exercise Leave, set `PREFLIGHT_LEAVE=0` and report that scenario as `N/A`.
Private games must handle departures through the final seat.

```sh
node --input-type=module <<'NODE'
import { randomUUID } from "node:crypto";

let stage = "configuration";
let reason = "request or JSON decoding failed";
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
function requireCheck(ok, message) {
  if (ok) return;
  reason = message;
  throw new Error();
}

try {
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
    requireCheck(response.status === 200, `HTTP ${response.status}`);
    const result = await response.json();
    requireCheck(object(result), "expected a JSON object");
    return result;
  }

  const health = await call("/health");
  requireCheck(health.status === "ok" && health.gameId === gameId, "health identity mismatch");

  const manifest = await call("/manifest");
  const isPrivate = manifest.playerViewMode === "private";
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
  state = await transition("/tick", {
    ctx: { tick: 1, inputs: [], elapsedSeconds: 1 / tickRateHz }, state, players,
  }, players);
  if (leave === "1") {
    for (const [index, playerId] of players.entries()) {
      const remaining = players.slice(index + 1);
      state = await transition("/onPlayerLeave", { playerId, state, players: remaining }, remaining);
    }
  }
  const leaveResult = leave === "1" ? "through final seat" : "N/A";
  const viewMode = isPrivate ? "private" : "public";
  console.log(`PASS ${viewMode} Room: health, manifest, init, tick, Leave ${leaveResult}`);
} catch {
  console.error(`FAIL ${stage} (${reason})`);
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
examples. Use the probe above separately for your own game's runtime.

- Node.js example preflight: `npm ci && npm run sdk:preflight`.
  To start the example after building, run
  `RANDSEED_GAME_ID=local-game PORT=8080 node node/examples/authoritative-room.mjs`.
- Rust tests: `cargo fmt --all --check && cargo test --workspace --locked`.
  To start the private example, run
  `RANDSEED_GAME_ID=local-game PORT=8080 cargo run --locked -p randseed-game-sdk --example authoritative_room`.
