import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createGameServer, validateGameManifest } from "../dist/index.js";

const manifest = {
  title: "Deadline fixture", version: "1.0.0", minPlayers: 1, maxPlayers: 2,
  tickRateHz: 1, persistentTable: true,
};
const optedIn = { ...manifest, guardedHumanActionsVersion: 2, guardedHumanActions: ["settle"] };
const action = { playerId: "p1", actionId: "confirmed", data: { action: "settle", actionGuard: "round-1" } };
const state = { phase: "open", deadlineMs: 1_000, applied: 0 };
const malformedClock = [null, 0, -1, 1.5, "1000", Number.MAX_SAFE_INTEGER + 1];

function deadlineFixture(seen) {
  return {
    manifest: () => optedIn,
    init: () => ({ state }),
    onPlayerJoin: (_playerId, current) => ({ state: current }),
    onPlayerLeave: (_playerId, current) => ({ state: current }),
    isGameOver: () => ({ over: false }),
    tick(ctx, current) {
      seen.push([ctx.tick, ctx.serverTimeMs, Object.hasOwn(ctx, "serverTimeMs")]);
      const next = { ...current };
      if (ctx.serverTimeMs !== undefined && ctx.serverTimeMs >= current.deadlineMs) next.phase = "expired";
      const actionResults = ctx.inputs.map(input => {
        if (next.phase === "open" && input.data.actionGuard === "round-1") {
          next.applied++;
          return { actionId: input.actionId, status: "applied" };
        }
        return { actionId: input.actionId, status: "rejected", code: "ACTION_PRECONDITION_FAILED" };
      });
      return { state: next, persist: false, actionResults };
    },
  };
}

async function start(t, seen) {
  process.env.RANDSEED_GAME_ID = "room-authority-fixture";
  const server = createGameServer(deadlineFixture(seen), 0);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return server.address().port;
}

function tickRequest(port, ctx) {
  return fetch(`http://127.0.0.1:${port}/tick`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ctx: { tick: 1, elapsedSeconds: 1, inputs: [], ...ctx }, players: ["p1"], state }),
  });
}

async function exchange(socket, message) {
  const reply = once(socket, "message");
  socket.send(JSON.stringify(message));
  const [event] = await reply;
  return JSON.parse(event.data);
}

test("guarded v2 has an explicit version and bounded unique action names", () => {
  validateGameManifest(manifest);
  validateGameManifest({ ...manifest, guardedHumanActions: ["settle"] });
  validateGameManifest(optedIn);
  validateGameManifest({ ...optedIn, guardedHumanActions: Array.from({ length: 64 }, (_, i) => `move_${i}`) });
  for (const override of [
    { guardedHumanActionsVersion: 1 }, { guardedHumanActionsVersion: null }, { guardedHumanActionsVersion: "2" },
    { guardedHumanActions: [] }, { guardedHumanActions: ["same", "same"] }, { guardedHumanActions: ["line\n"] },
    { guardedHumanActions: ["é"] }, { guardedHumanActions: ["a".repeat(65)] },
    { guardedHumanActions: Array.from({ length: 65 }, (_, i) => `move_${i}`) },
  ]) {
    assert.throws(() => validateGameManifest({ ...optedIn, ...override }), { code: "INVALID_MANIFEST" });
  }
  assert.throws(() => validateGameManifest({ ...manifest, guardedHumanActionsVersion: 2 }), { code: "INVALID_MANIFEST" });
});

test("HTTP tick preserves absent time and expires a sleeping round before checking its old action", async t => {
  const seen = [];
  const port = await start(t, seen);
  const manifestResponse = await fetch(`http://127.0.0.1:${port}/manifest`);
  const declared = await manifestResponse.json();
  assert.equal(declared.guardedHumanActionsVersion, 2);
  assert.deepEqual(declared.guardedHumanActions, ["settle"]);
  assert.equal((await tickRequest(port, {})).status, 200);
  const before = await tickRequest(port, { serverTimeMs: 999, inputs: [action] });
  assert.equal((await before.json()).actionResults[0].status, "applied");
  const after = await tickRequest(port, { tick: 2, serverTimeMs: 5_000, inputs: [action] });
  assert.equal(after.status, 200);
  const expired = await after.json();
  assert.deepEqual(expired.state, { ...state, phase: "expired" });
  assert.equal(expired.actionResults[0].code, "ACTION_PRECONDITION_FAILED");
  for (const serverTimeMs of malformedClock) {
    const rejected = await tickRequest(port, { serverTimeMs });
    assert.equal(rejected.status, 400);
  }
  assert.deepEqual(seen, [[1, undefined, false], [1, 999, true], [2, 5_000, true]]);
});

test("Stream retains the original replay time, validates malformed values, and advances after sleep", async t => {
  const seen = [];
  const port = await start(t, seen);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/stream`);
  await once(socket, "open");
  const hydrate = { type: "hydrate", matchId: "deadline", tickRateHz: 1, tick: 0, state, players: ["p1"] };
  try {
    const rejected = await exchange(socket, { ...hydrate, replay: [{ tick: 1, serverTimeMs: 0 }] });
    assert.equal(rejected.code, "INVALID_STREAM_MESSAGE");
    const hydrated = await exchange(socket, { ...hydrate, replay: [{ tick: 1 }, { tick: 2, serverTimeMs: 999 }] });
    assert.equal(hydrated.type, "hydrated");
    for (const serverTimeMs of malformedClock) {
      assert.equal((await exchange(socket, { type: "step", tick: 3, serverTimeMs })).code, "INVALID_STREAM_MESSAGE");
    }
    const advanced = await exchange(socket, {
      type: "step", tick: 3, serverTimeMs: 5_000, inputs: [action], wantState: true,
    });
    assert.equal(advanced.type, "stepResult");
    assert.deepEqual(advanced.state, { ...state, phase: "expired" });
    assert.equal(advanced.actionResults[0].code, "ACTION_PRECONDITION_FAILED");
    const legacyStep = await exchange(socket, { type: "step", tick: 4, wantState: true });
    assert.equal(legacyStep.type, "stepResult");
    assert.deepEqual(legacyStep.state, advanced.state);
    assert.deepEqual(seen, [[1, undefined, false], [2, 999, true], [3, 5_000, true], [4, undefined, false]]);
  } finally {
    socket.close();
  }
});
