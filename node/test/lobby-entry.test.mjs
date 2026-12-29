import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createGameServer, SdkProtocolError } from "../dist/index.js";

const fixture = JSON.parse(await readFile(
  new URL("../../protocol/fixtures/lobby-entry-v1.json", import.meta.url),
  "utf8",
));
const direct = fixture.cases[0].request;
const endpoint = "/authorizeLobbyEntry";
const marker = "private-lobby-test-marker";

async function serve(t, methods = {}) {
  const game = {
    manifest: () => ({
      title: "Lobby fixture", version: "1", minPlayers: 1, maxPlayers: 4,
      tickRateHz: 2, persistentTable: false,
    }),
    init: () => ({ state: { round: 1 } }),
    tick: (_context, state) => ({ state, persist: false }),
    onPlayerJoin: (_playerId, state) => ({ state }),
    onPlayerLeave: (_playerId, state) => ({ state }),
    isGameOver: () => ({ over: false }),
    ...methods,
  };
  const server = createGameServer(game, 0);
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) =>
    server.close(error => error ? reject(error) : resolve())));
  return { url: `http://127.0.0.1:${server.address().port}`, game };
}

function post(url, data, { path = endpoint, raw = false } = {}) {
  return fetch(url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? data : JSON.stringify(data),
  });
}

async function assertError(response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.equal(body.code, code);
  assert.equal(body.retryable, false);
  assert.deepEqual(Object.keys(body).sort(), ["code", "creatorAction", "error", "retryable"]);
  assert.ok(!JSON.stringify(body).includes(marker));
}

test("the real HTTP route preserves the shared direct and invitation decisions", async t => {
  const calls = [];
  const service = await serve(t, {
    async authorizeLobbyEntry(input, state) {
      calls.push({ receiver: this, input, state });
      return { allowed: state.acceptingPlayers };
    },
  });
  const repeated = fixture.cases.find(vector => vector.name === "general-invitation");
  const expected = [...fixture.cases, repeated];
  for (const vector of expected) {
    const response = await post(service.url, vector.request);
    assert.equal(response.status, 200, vector.name);
    assert.deepEqual(await response.json(), vector.decision);
  }
  assert.deepEqual(calls.map(({ receiver, ...input }) => {
    assert.equal(receiver, service.game);
    return input;
  }), expected.map(vector => vector.request));
});

test("committed game state can contain a game-owned roster without adding authorization fields", async t => {
  const state = { joined: ["game-owned-slot"], round: 2 };
  const { url } = await serve(t, {
    authorizeLobbyEntry(input, actualState) {
      assert.deepEqual(input, direct.input);
      assert.deepEqual(actualState, state);
      return { allowed: false };
    },
  });
  const response = await post(url, { input: direct.input, state });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { allowed: false });
});

test("a missing opt-in callback denies exact entry and preserves the other HTTP routes", async t => {
  const { url } = await serve(t);
  await assertError(await post(url, direct), 501, "UNSUPPORTED_FEATURE");
  const manifest = await fetch(url + "/manifest");
  assert.equal(manifest.status, 200);
  assert.equal((await manifest.json()).title, "Lobby fixture");
  const joined = await post(url, { playerId: "fixture-player", state: { round: 1 } }, {
    path: "/onPlayerJoin",
  });
  assert.equal(joined.status, 200);
  assert.deepEqual(await joined.json(), { state: { round: 1 } });
  await assertError(await fetch(url + endpoint), 404, "NOT_FOUND");
});

function malformedInputs() {
  const input = direct.input;
  const invitation = fixture.cases[1].request.input.invitation;
  const invalidInput = [
    null,
    { ...input, playerId: input.playerId.toUpperCase() },
    { ...input, playerId: input.playerId + "\n" },
    { ...input, reference: "a".repeat(31) },
    { ...input, operationId: "" },
    { ...input, operationId: "a".repeat(129) },
    { ...input, operationId: "retry\n" },
    { ...input, operationId: "retry/3" },
    { ...input, roomId: marker },
    { ...input, invitation: null },
    { ...input, invitation: { ...invitation, issuerId: "invalid" } },
    { ...input, invitation: { ...invitation, targeted: "false" } },
    { ...input, invitation: { ...invitation, token: marker } },
  ];
  return [
    ...invalidInput.map(value => ({ input: value, state: direct.state })),
    { input, state: direct.state, principal: marker },
    { input },
    { state: direct.state },
    [],
  ];
}

test("malformed metadata and oversized requests fail before invoking the game", async t => {
  let called = 0;
  const { url } = await serve(t, {
    authorizeLobbyEntry() {
      called += 1;
      return { allowed: true };
    },
  });
  for (const body of malformedInputs()) {
    await assertError(await post(url, body), 400, "INVALID_REQUEST");
  }
  await assertError(await post(url, "{", { raw: true }), 400, "INVALID_REQUEST");
  const nonFiniteState = `{"input":${JSON.stringify(direct.input)},"state":1e400}`;
  await assertError(await post(url, nonFiniteState, { raw: true }), 400, "INVALID_REQUEST");
  const oversized = { input: direct.input, state: "x".repeat(1024 * 1024) };
  await assertError(await post(url, oversized), 413, "RESOURCE_LIMIT_EXCEEDED");
  assert.equal(called, 0);
});

test("callback throws and rejections produce a sanitized 500 denial", async t => {
  const callbacks = [
    () => { throw new Error(marker); },
    async () => { throw new SdkProtocolError("INVALID_STATE", marker); },
  ];
  for (const authorizeLobbyEntry of callbacks) {
    const { url } = await serve(t, { authorizeLobbyEntry });
    await assertError(await post(url, direct), 500, "CALLBACK_FAILED");
  }
});

test("reading a failing callback property does not expose its error", async t => {
  const { url, game } = await serve(t);
  Object.defineProperty(game, "authorizeLobbyEntry", {
    get() {
      throw new SdkProtocolError("INVALID_STATE", marker);
    },
  });
  await assertError(await post(url, direct), 500, "CALLBACK_FAILED");
});

test("callback returns must be exact boolean decisions", async t => {
  const invalid = [
    true, null, {}, { allowed: 0 }, { allowed: true, state: marker },
    Object.create({ allowed: true }),
    Object.defineProperty({}, "allowed", { get() { throw new Error(marker); }, enumerable: true }),
  ];
  for (const value of invalid) {
    const { url } = await serve(t, { authorizeLobbyEntry: () => value });
    await assertError(await post(url, direct), 500, "INVALID_RESULT");
  }
});
