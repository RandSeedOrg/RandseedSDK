import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../bin/room-check.mjs", import.meta.url));
const exec = promisify(execFile);
const secret = "fixture-secret";
const manifest = {
  title: secret, version: "1", minPlayers: 2, maxPlayers: 2, tickRateHz: 5,
  persistentTable: false, playerViewMode: "private", activeRosterVersion: 1,
};

test("Room CLI checks a disposable HTTP game", async t => {
  let variant, requests;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    requests.push([req.method, req.url, body]);
    const invalidTick = variant === "malformed" && req.url === "/tick";
    const state = req.url === "/tick" ? { tick: body.ctx.tick, value: secret } : secret;
    const result = { state, persist: invalidTick ? secret : true };
    if (variant !== "public") {
      const roster = body?.players ?? [];
      result.playerViews = Object.fromEntries(roster.map(id => [id, secret]));
      if (!roster.length && req.url === variant) result.playerViews[secret] = secret;
    }
    if (req.url === "/health") {
      if (variant === "redirect") res.writeHead(302, { location: "/manifest" });
      res.end(JSON.stringify({ status: "ok", gameId: "local-game" }));
    } else if (req.url === "/manifest") {
      const { activeRosterVersion, playerViewMode, ...common } = manifest;
      res.end(JSON.stringify(variant === "legacy" ? { ...common, playerViewMode }
        : variant === "public" ? common : manifest));
    } else if (req.url === "/isGameOver") {
      res.end(JSON.stringify({ over: variant === "malformed-game-result" ? secret : false }));
    } else {
      res.end(JSON.stringify(result));
    }
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");

  const cases = [
    ["doctor", "", "", ["GET /health"]],
    ["validate", "", "", ["GET /health", "GET /manifest"]],
    ["validate", "public", "", ["GET /health", "GET /manifest"]],
    ["doctor", "wrong-id", "identity mismatch", ["GET /health"]],
    ["doctor", "redirect", "HTTP 302", ["GET /health"]],
    ["validate", "legacy", "requires activeRosterVersion", ["GET /health", "GET /manifest"]],
    ["integration", "", ""],
    ["integration", "public", ""],
    ["integration", "malformed-game-result", "/isGameOver"],
    ["integration", "/onPlayerLeave", "/onPlayerLeave"],
    ["integration", "/tick", "/tick"],
    ["integration", "malformed", "/tick"],
    ["integration", "invalid-fixture", "invalid PREFLIGHT", ["GET /health", "GET /manifest"]],
    [secret, "", "usage", []],
  ];
  for (const [command, mode, error, expected] of cases) {
    await t.test([command === secret ? "unknown command" : command, mode].join(" ").trim(), async () => {
      variant = mode;
      requests = [];
      const env = { PORT: String(server.address().port), RANDSEED_GAME_ID: mode === "wrong-id" ? secret : "local-game" };
      if (mode === "invalid-fixture") env.PREFLIGHT_OPTIONS = secret;
      const run = await exec(process.execPath, [cli, command], { env }).catch(failure => failure);
      assert.equal(run.code ?? 0, error ? 1 : 0);
      const output = run.stdout + run.stderr;
      assert.ok(output.includes("Target host UNVERIFIED."));
      assert.ok(output.includes(error ? "FAIL LOCAL " : `PASS LOCAL ${command}`));
      assert.ok(output.includes(error) && !output.includes(secret));
      if (expected) assert.deepEqual(requests.map(([method, route]) => `${method} ${route}`), expected);
      if (command !== "integration" || error) return;
      const callbacks = requests.slice(2);
      assert.ok(callbacks.every(([method]) => method === "POST"));
      assert.deepEqual(callbacks.map(([, route, body]) =>
        [route, body.players, body.playerId ?? body.ctx?.tick]), mode === "public" ? [
        ["/init", ["seat-a", "seat-b"], undefined],
        ["/tick", undefined, 1],
        ["/isGameOver", undefined, undefined],
        ["/onPlayerLeave", undefined, "seat-a"],
        ["/onPlayerLeave", undefined, "seat-b"],
      ] : [
        ["/init", ["seat-a", "seat-b"], undefined],
        ["/tick", ["seat-a", "seat-b"], 1],
        ["/isGameOver", undefined, undefined],
        ["/onPlayerLeave", ["seat-b"], "seat-a"],
        ["/onPlayerJoin", ["seat-b", "seat-a"], "seat-a"],
        ["/onPlayerLeave", ["seat-a"], "seat-b"],
        ["/onPlayerLeave", [], "seat-a"],
        ["/tick", [], 2],
        ["/isGameOver", undefined, undefined],
      ]);
      for (const [index, [, route, body]] of callbacks.entries()) {
        if (route === "/isGameOver") {
          assert.deepEqual(body, { state: { tick: callbacks[index - 1][2].ctx.tick, value: secret } });
        }
        if (route === "/tick") assert.equal(body.ctx.elapsedSeconds, body.ctx.tick / manifest.tickRateHz);
      }
    });
  }
});

test("Room CLI leaves the required platform.data host check unverified", async t => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.end(JSON.stringify({ status: "ok", gameId: "local-game" }));
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");

  const env = {
    PORT: String(server.address().port),
    RANDSEED_GAME_ID: "local-game",
    GAME_DATA_STORE_ENABLED: "true",
  };
  const { stdout, stderr } = await exec(process.execPath, [cli, "doctor"], { env });

  assert.deepEqual(requests, ["GET /health"]);
  assert.equal(stderr, "");
  assert.match(stdout, /PASS LOCAL doctor\. Target host UNVERIFIED\./);
  assert.match(stdout, /For games using platform\.data, required host setting GAME_DATA_STORE_ENABLED=true is UNVERIFIED\./);
  assert.match(stdout, /Release acceptance requires verified host configuration and readback after a restart and a new release\./);
  assert.match(stdout, /Data kept only in room memory can be lost\./);
});

function rosterResult(req, body, route, variant) {
  const matchId = body.matchId ?? body.state.matchId;
  const result = req.url === "/isGameOver"
    ? { over: true, summary: { winnerPlayerId: secret, durationSeconds: 1 },
      nextMatchPolicy: { mode: "close_room", timeoutMs: 0 } }
    : { state: { matchId }, persist: true,
      playerViews: Object.fromEntries(body.players.map(id => [id, {}])) };
  if (req.url !== route) return result;
  const participant = { playerId: variant === "unknown" ? secret : "seat-a", outcome: "loss", rank: 2, metrics: {} };
  const event = {
    schemaVersion: 1, eventId: "result-one", matchId: variant === "wrong-match" ? secret : matchId,
    unitId: "one", unitType: "match", rulesVersion: "1", definitionVersion: "1", participants: [participant],
  };
  if (variant === "duplicate") event.participants.push(participant);
  result.resultUnits = variant === "valid" ? [event, { ...event, eventId: "result-two", unitId: "two" }] : [event];
  return result;
}

test("Room CLI validates Result Units against the assigned roster and match", async t => {
  let route, variant;
  const server = createServer(async (req, res) => {
    const send = value => res.end(JSON.stringify(value));
    if (req.url === "/health") return send({ status: "ok", gameId: "local-game" });
    if (req.url === "/manifest") return send({ ...manifest, minPlayers: 1 });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return send(rosterResult(req, JSON.parse(Buffer.concat(chunks)), route, variant));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const env = { PORT: String(server.address().port), RANDSEED_GAME_ID: "local-game", PREFLIGHT_PLAYERS: '["seat-a"]' };
  const cases = [
    ["/init", "unknown"], ["/tick", "unknown"], ["/isGameOver", "wrong-match"],
    ["/isGameOver", "unknown"], ["/onPlayerJoin", "unknown"], ["/tick", "duplicate"],
    ["/onPlayerLeave", "valid"], ["/isGameOver", "valid"],
  ];
  for ([route, variant] of cases) {
    await t.test(`${route} ${variant}`, async () => {
      const run = await exec(process.execPath, [cli, "integration"], { env }).catch(error => error);
      if (variant === "valid") {
        assert.equal(run.code ?? 0, 0);
        assert.match(run.stdout, /^PASS LOCAL integration/);
        return;
      }
      assert.equal(run.code, 1);
      assert.ok(run.stderr.startsWith(`FAIL LOCAL ${route} (`));
      assert.match(run.stderr, variant === "duplicate"
        ? /response violates the Room Host contract/
        : /result unit roster mismatch/);
      assert.doesNotMatch(run.stderr, new RegExp(secret));
    });
  }
});
