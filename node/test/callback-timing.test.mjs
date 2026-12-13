import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { createGameServer, SdkProtocolError } from "../dist/index.js";

const state = { marker: "private-state-marker" };
const tickBody = {
  ctx: {
    tick: 1,
    elapsedSeconds: 0.05,
    inputs: [{ playerId: "private-player-marker", data: { marker: "private-input-marker" } }],
  },
  state,
};
const privateError = "private-callback-error";

function deferred() {
  let resolve;
  const promise = new Promise(complete => { resolve = complete; });
  return { promise, resolve };
}

async function startServer(t, overrides = {}) {
  const log = new EventEmitter();
  const events = [];
  const lines = [];
  t.mock.method(console, "warn", (prefix, payload) => {
    lines.push([prefix, payload]);
    if (prefix === "[server-sdk] callback timing") {
      const event = JSON.parse(payload);
      events.push(event);
      log.emit(event.outcome, event);
    }
  });
  t.mock.method(console, "error", (...line) => lines.push(line));
  const server = createGameServer({
    manifest: () => ({
      title: "Timing test", version: "1.0.0", minPlayers: 1, maxPlayers: 4, tickRateHz: 20, persistentTable: false,
    }),
    tick: () => ({ state: {}, persist: false }),
    isGameOver: () => ({ over: false }),
    ...overrides,
  }, 0);
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, signal = AbortSignal.timeout(10_000)) =>
    fetch(`${baseUrl}${path}?probe=private-query-marker`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  return { events, lines, log, post };
}

function assertTiming(event, callback, outcome, phase) {
  assert.deepEqual(Object.keys(event).sort(), ["callback", "elapsedMs", "outcome", "phase", "phaseMs"]);
  assert.equal(event.callback, callback);
  assert.equal(event.outcome, outcome);
  assert.equal(event.phase, phase);
  assert.deepEqual(Object.keys(event.phaseMs).sort(), ["callback", "manifest", "request", "response", "result"]);
  const durations = Object.values(event.phaseMs);
  assert.ok(durations.every(ms => Number.isSafeInteger(ms) && ms >= 0));
  assert.equal(event.elapsedMs, durations.reduce((total, ms) => total + ms, 0));
}

test("slow tick warns while pending, finishes once, and stays isolated from a concurrent fast request", { timeout: 15_000 }, async t => {
  const held = deferred();
  let invocations = 0;
  const { events, lines, log, post } = await startServer(t, {
    async tick() {
      invocations++;
      await held.promise;
      return { state, persist: false };
    },
  });
  const pending = once(log, "pending", { signal: AbortSignal.timeout(10_000) });
  const request = post("/tick", tickBody);
  try {
    const [warning] = await Promise.race([pending, request.then(response => {
      assert.fail(`Tick returned HTTP ${response.status} before the pending warning`);
    })]);
    assertTiming(warning, "tick", "pending", "callback");
    assert.equal(events.length, 1);
    assert.equal(invocations, 1);
    const fast = await post("/isGameOver", { state });
    assert.equal(fast.status, 200);
    assert.deepEqual(await fast.json(), { over: false });
    assert.equal(events.length, 1);
  } finally {
    held.resolve();
  }
  const response = await request;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { state, persist: false });
  assert.equal(invocations, 1);
  assert.equal(events.length, 2);
  assertTiming(events[1], "tick", "finished", "response");
  assert.ok(events[1].phaseMs.callback >= events[0].phaseMs.callback);
  assert.doesNotMatch(JSON.stringify(lines), /private-/);
});

test("failure timing identifies the failed phase and preserves existing error responses", async t => {
  let gameOverInvocations = 0;
  const { events, lines, post } = await startServer(t, {
    manifest() { throw new SdkProtocolError("INVALID_MANIFEST", privateError); },
    isGameOver() {
      gameOverInvocations++;
      if (gameOverInvocations === 1) throw new Error(privateError);
      if (gameOverInvocations === 2) return Promise.reject(new SdkProtocolError("CALLBACK_FAILED", privateError));
      if (gameOverInvocations === 3) return {};
      return new Proxy({ over: false }, {
        get(target, key) {
          if (key === "toJSON") throw new Error(privateError);
          return Reflect.get(target, key);
        },
      });
    },
  });
  const cases = [
    ["/isGameOver", {}, 400, "INVALID_STATE", "request"],
    ["/tick", tickBody, 500, "INVALID_MANIFEST", "manifest"],
    ["/isGameOver", { state }, 500, "CALLBACK_FAILED", "callback"],
    ["/isGameOver", { state }, 500, "CALLBACK_FAILED", "callback"],
    ["/isGameOver", { state }, 500, "INVALID_RESULT", "result"],
    ["/isGameOver", { state }, 500, "INTERNAL_ERROR", "result"],
  ];
  for (const [path, body, status, code, phase] of cases) {
    const response = await post(path, body);
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, code);
    assertTiming(events.at(-1), path.slice(1), "failed", phase);
  }
  assert.equal(events.length, cases.length);
  assert.equal(gameOverInvocations, 4);
  assert.doesNotMatch(JSON.stringify(lines), /private-/);
});

test("early close reports the active phase once while the callback continues", { timeout: 15_000 }, async t => {
  const entered = deferred();
  const held = deferred();
  let invocations = 0;
  const { events, lines, log, post } = await startServer(t, {
    async isGameOver() {
      invocations++;
      entered.resolve();
      await held.promise;
      throw new Error(privateError);
    },
  });
  const aborted = once(log, "aborted", { signal: AbortSignal.timeout(10_000) });
  const controller = new AbortController();
  const request = post("/isGameOver", { state }, controller.signal);
  try {
    await entered.promise;
    controller.abort();
    await assert.rejects(request, { name: "AbortError" });
    const [terminal] = await aborted;
    assertTiming(terminal, "isGameOver", "aborted", "callback");
  } finally {
    held.resolve();
  }
  await setImmediate();
  assert.equal(invocations, 1);
  assert.deepEqual(events.filter(({ outcome }) => outcome !== "pending").map(({ outcome }) => outcome), ["aborted"]);
  assert.doesNotMatch(JSON.stringify(lines), /private-/);
});

test("a synchronous callback that delays the timer still produces terminal timing", async t => {
  const { events, post } = await startServer(t, {
    isGameOver() {
      const flag = new Int32Array(new SharedArrayBuffer(4));
      Atomics.wait(flag, 0, 0, 1_050);
      return { over: false };
    },
  });
  const response = await post("/isGameOver", { state });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { over: false });
  assert.equal(events.length, 1);
  assertTiming(events[0], "isGameOver", "finished", "response");
  assert.ok(events[0].phaseMs.callback >= 1_000);
});
