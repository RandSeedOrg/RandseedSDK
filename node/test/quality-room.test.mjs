import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkPackage } from "../bin/deploy-artifacts.mjs";
import { inspectRoom } from "../bin/quality-room.mjs";

const major = process.versions.node.split(".")[0];
const locallySupported = process.platform === "linux" && ["22", "24"].includes(major);
const room = { players: ["synthetic-seat"], options: { amount: 11 } };

function fixture(t, game, runtime = `nodejs-${major}`) {
  const temporary = mkdtempSync(join(tmpdir(), "randseed-room-fixture-"));
  const root = join(temporary, "source");
  t.after(() => rmSync(temporary, { force: true, recursive: true }));
  mkdirSync(join(root, "build"), { recursive: true });
  writeFileSync(join(root, "build", "game.mjs"), game);
  const plan = { backend: { runtime, entrypoint: "game.mjs", port: 8080 } };
  return {
    root, plan,
    run(scope = "build", capabilities = ["room"], packaged = true) {
      const report = { scope, checks: [], fixes: [] };
      if (packaged) assert.equal(checkPackage(root, plan, report.checks), true);
      inspectRoom(root, plan, { capabilities, room }, report);
      assert.deepEqual(readdirSync(temporary), ["source"]);
      assert.deepEqual(readdirSync(root), ["build"]);
      assert.doesNotMatch(JSON.stringify(report), /private-marker|synthetic-seat|randseed-room-fixture-/);
      return report.checks.filter(check => check.group === "room");
    },
  };
}

function server(privateRoster) {
  return `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { createServer } from "node:http";
    assert.equal(process.env.RANDSEED_QUALITY_FIXTURE_SECRET, undefined);
    assert.equal(process.env.PREFLIGHT_PLAYERS, undefined);
    assert.equal(JSON.parse(readFileSync("manifest.json")).entrypoint, "game.mjs");
    assert.equal(import.meta.main, true);
    console.log("private-marker");
    createServer(async (request, response) => {
      assert.equal(request.socket.localAddress, "127.0.0.1");
      assert.notEqual(request.socket.localPort, Number(process.env.PORT));
      const send = body => response.end(JSON.stringify(body));
      if (request.url === "/health") return send({ status: "ok", gameId: process.env.RANDSEED_GAME_ID });
      if (request.url === "/manifest") return send({
        title: "Synthetic private game", version: "1", minPlayers: 1, maxPlayers: 1,
        tickRateHz: 5, persistentTable: false, playerViewMode: "private",
        activeRosterVersion: ${privateRoster},
      });
      if (request.url === "/isGameOver") return send({ over: false });
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (request.url === "/init") {
        assert.deepEqual(body.players, ["synthetic-seat"]);
        assert.deepEqual(body.options, { amount: 11 });
      }
      return send({ state: {}, persist: false, playerViews: Object.fromEntries(body.players.map(id => [id, {}])) });
    }).listen(Number(process.env.PORT));
  `;
}

test("verified package runs private Room integration with synthetic inputs", { skip: !locallySupported || major !== "24" }, t => {
  const name = "RANDSEED_QUALITY_FIXTURE_SECRET";
  process.env[name] = "private-marker";
  t.after(() => delete process.env[name]);
  const [check] = fixture(t, server(1)).run();
  assert.equal(check.code, "QUALITY_ROOM_PASSED");
  assert.equal(check.status, "PASS");
  assert.match(check.message, /Target host UNVERIFIED/);
});

test("verified package reports the failing contract route without logs", { skip: !locallySupported || major !== "24" }, t => {
  const [check] = fixture(t, server(2)).run();
  assert.equal(check.status, "FAIL");
  assert.equal(check.code, "QUALITY_ROOM_CONTRACT_FAILED");
  assert.match(check.message, /\/manifest/);
});

test("unselected, read-only, and unverified package modes do not start Room", t => {
  const game = fixture(t, "process.exit(1);");
  assert.deepEqual(game.run("build", []), []);
  assert.equal(game.run("inspect")[0].code, "QUALITY_ROOM_PACKAGE_UNAVAILABLE");
  assert.equal(game.run("build", ["room"], false)[0].status, "UNVERIFIED");
  const unsupported = fixture(t, "process.exit(1);", "rust");
  assert.equal(unsupported.run()[0].code, "QUALITY_ROOM_RUNTIME_UNSUPPORTED");
});

test("incomplete startup cannot pass", { skip: !locallySupported }, t => {
  const [check] = fixture(t, "throw new Error('private-marker');").run();
  assert.equal(check.status, "UNVERIFIED");
  assert.equal(check.code, "QUALITY_ROOM_STARTUP_UNAVAILABLE");
});
