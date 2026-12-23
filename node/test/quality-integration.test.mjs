import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const DEMO = fileURLToPath(new URL("../../protocol/quality", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const PRIVATE = "fixture-private-marker";
const SERVER = "build/server.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-quality-integration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, contents) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: root, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  return {
    root, save,
    commit() {
      git("add", "-A");
      git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Quality fixture");
    },
    run(expected, flags = [], cli = CLI) {
      const result = spawnSync(process.execPath, [cli, "preflight", "--json", ...flags], {
        cwd: root, env: { ...process.env, RANDSEED_QUALITY_FIXTURE_PRIVATE: PRIVATE },
        encoding: "utf8", timeout: 35_000,
      });
      const detail = result.error?.message ?? result.stdout;
      if (typeof expected !== "function") assert.equal(result.status, expected, detail);
      assert.equal(result.stderr, "");
      assert.doesNotMatch(result.stdout, new RegExp(PRIVATE));
      const report = JSON.parse(result.stdout);
      if (typeof expected === "function") assert.equal(result.status, expected(report), detail);
      return report;
    },
  };
}

function roomConfig(game, runtime) {
  game.save("randseed.fullstack.json", JSON.stringify({
    backend: { runtime, entrypoint: SERVER }, room: { allocationPolicy: "matchmaking" },
  }));
}

function roomServer(rosterVersion, expectedMajor = process.versions.node.split(".")[0]) {
  return [
    'import { createServer } from "node:http";',
    'import { readFileSync, writeFileSync } from "node:fs";',
    'if (process.versions.node.split(".")[0] !== ' + JSON.stringify(expectedMajor) + ') throw Error("Wrong server Node.js major");',
    'writeFileSync("fixture-started", "started");',
    'if (process.env.RANDSEED_QUALITY_FIXTURE_PRIVATE) throw Error("Inherited environment");',
    'if (JSON.parse(readFileSync("manifest.json")).entrypoint !== "build/server.mjs") throw Error("Missing staged manifest");',
    'console.error(' + JSON.stringify(PRIVATE) + ');',
    'createServer(async (req, res) => {',
    '  const send = value => res.end(JSON.stringify(value));',
    '  if (req.url === "/health") return send({ status: "ok", gameId: process.env.RANDSEED_GAME_ID });',
    '  if (req.url === "/manifest") return send({ title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 1,',
    '    tickRateHz: 5, persistentTable: false, playerViewMode: "private", activeRosterVersion: ' + rosterVersion + ' });',
    '  if (req.url === "/isGameOver") return send({ over: false });',
    '  const body = [];',
    '  for await (const chunk of req) body.push(chunk);',
    '  const { players } = JSON.parse(Buffer.concat(body));',
    '  return send({ state: {}, persist: false, playerViews: Object.fromEntries(players.map(id => [id, {}])) });',
    '}).listen(Number(process.env.PORT));',
  ].join("\n");
}

function check(report, group) {
  return report.checks.find(item => item.stage === "quality" && item.group === group);
}

test("preflight runs an opted-in private Room from the staged package", BUILD, t => {
  const game = fixture(t);
  const currentMajor = process.versions.node.split(".")[0];
  roomConfig(game, `nodejs-${currentMajor}`);
  game.save("randseed.quality.json", JSON.stringify({
    version: 1, capabilities: ["room"], scenarios: ["version-build"], room: { players: ["seat-test"] },
  }));
  game.save("test/randseed/version-build.test.mjs", 'export default ({assert}) => assert.equal(process.env.RANDSEED_GAME_ID, "local-game");');
  game.save(SERVER, roomServer(1));
  game.commit();

  const inspection = game.run(2, ["--read-only"]);
  assert.equal(check(inspection, "room").code, "QUALITY_ROOM_PACKAGE_UNAVAILABLE");
  assert.equal(check(inspection, "version-build").code, "QUALITY_SCENARIO_NOT_RUN");
  assert.equal(existsSync(join(game.root, "fixture-started")), false);
  const report = game.run(0);
  assert.ok(report.checks.some(item => item.code === "PACKAGE_ARCHIVE_READY" && item.status === "PASS"));
  assert.equal(check(report, "room").code, "QUALITY_ROOM_PASSED");
  assert.match(check(report, "room").message, /Target host UNVERIFIED/);
  assert.equal(check(report, "version-build").assertions, 1);
  assert.ok(report.checks.indexOf(check(report, "room")) < report.checks.indexOf(check(report, "version-build")));

  const bin = mkdtempSync(join(tmpdir(), "randseed-quality-bin-only-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  cpSync(dirname(CLI), join(bin, "bin"), { recursive: true });
  assert.equal(check(game.run(2, [], join(bin, "bin/randseed.mjs")), "room").code, "QUALITY_ROOM_CHECKER_UNAVAILABLE");

  game.save(SERVER, roomServer(2));
  game.commit();
  const failure = game.run(1);
  assert.equal(check(failure, "room").code, "QUALITY_ROOM_CONTRACT_FAILED");
  assert.match(check(failure, "room").message, /\/manifest/);
  assert.equal(check(failure, "version-build").status, "PASS");

  const alternateMajor = currentMajor === "22" ? "24" : "22";
  roomConfig(game, `nodejs-${alternateMajor}`);
  game.save(SERVER, roomServer(1, alternateMajor));
  game.commit();
  const unavailable = "QUALITY_ROOM_RUNTIME_UNSUPPORTED";
  const alternate = game.run(result => check(result, "room").code === unavailable ? 2 : 0);
  const alternateRoom = check(alternate, "room");
  assert.ok([unavailable, "QUALITY_ROOM_PASSED"].includes(alternateRoom.code));
  assert.ok(alternateRoom.message.includes(`Node.js ${alternateMajor}`));
});

test("preflight counts copied starter scenarios and leaves game behavior unverified", BUILD, t => {
  const game = fixture(t);
  for (const name of ["randseed.quality.json", "adapter.mjs", "kit.mjs", "test"]) {
    cpSync(join(DEMO, name), join(game.root, name), { recursive: true });
  }
  game.commit();
  const report = game.run(2);
  const samples = report.checks.filter(item => item.code === "QUALITY_SCENARIO_SAMPLE_ONLY");
  assert.deepEqual(samples.map(item => item.group), ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"]);
  assert.ok(samples.every(item => item.status === "UNVERIFIED" && item.assertions > 0));
  assert.match(report.fixes.find(item => item.code === "QUALITY_SCENARIO_SAMPLE_ONLY").action, /your game's implementation/);

  const path = "test/randseed/cold-start.test.mjs";
  rmSync(join(game.root, path));
  game.commit();
  assert.equal(check(game.run(2), "cold-start").code, "QUALITY_SCENARIO_UNAVAILABLE");
  cpSync(join(DEMO, path), join(game.root, path));
  game.commit();
  assert.equal(check(game.run(2), "cold-start").code, "QUALITY_SCENARIO_SAMPLE_ONLY");
});
