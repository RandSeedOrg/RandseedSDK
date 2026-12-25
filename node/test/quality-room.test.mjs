import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { checkPackage } from "../bin/deploy-artifacts.mjs";
import { inspectRoom } from "../bin/quality-room.mjs";
import { buildFindings } from "../bin/report-findings.mjs";
import { guidanceFor } from "../bin/report-guidance.mjs";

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
  const quality = { room };
  let lastReport;
  return {
    root, plan,
    get lastReport() { return lastReport; },
    get guardV2Actions() { return quality.guardV2Actions; },
    run(scope = "build", capabilities = ["room"], packaged = true, gameplay) {
      const report = lastReport = { scope, checks: [], fixes: [] };
      if (packaged) assert.equal(checkPackage(root, plan, report.checks), true);
      Object.assign(quality, { capabilities, gameplay });
      inspectRoom(root, plan, quality, report);
      assert.deepEqual(readdirSync(temporary), ["source"]);
      assert.deepEqual(readdirSync(root), ["build"]);
      assert.doesNotMatch(JSON.stringify(report), /private-marker|synthetic-seat|randseed-room-fixture-/);
      return report.checks.filter(check => check.group === "room");
    },
  };
}

function server(privateRoster, guard = {}, expectedMajor = major, terminal = null) {
  return `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { createServer } from "node:http";
    assert.equal(process.versions.node.split(".")[0], ${JSON.stringify(expectedMajor)});
    assert.equal(process.env.RANDSEED_QUALITY_FIXTURE_SECRET, undefined);
    assert.equal(process.env.PREFLIGHT_PLAYERS, undefined);
    assert.equal(process.argv.includes("--gameplay-profile-stdin"), false);
    assert.equal(process.argv.includes("--preflight-stdin"), false);
    assert.equal(JSON.parse(readFileSync("manifest.json")).entrypoint, "game.mjs");
    if (import.meta.main !== undefined) assert.equal(import.meta.main, true);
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
        ...${JSON.stringify(guard)},
      });
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (request.url === "/init") {
        assert.deepEqual(body.players, ["synthetic-seat"]);
        assert.deepEqual(body.options, { amount: 11 });
      }
      const terminal = ${JSON.stringify(terminal)};
      const matchId = body.matchId ?? body.state.matchId;
      if (request.url === "/isGameOver") {
        if (!terminal) return send({ over: false });
        return send({
          over: true, summary: { winnerPlayerId: "private-marker", durationSeconds: 1 },
          nextMatchPolicy: { mode: "close_room", timeoutMs: 0 },
          resultUnits: [{
            schemaVersion: 1, eventId: "settlement", matchId: terminal === "wrong-match" ? "private-marker" : matchId,
            unitId: "final", unitType: "match", rulesVersion: "1", definitionVersion: "1",
            participants: [{
              playerId: terminal === "unknown-player" ? "private-marker" : "synthetic-seat",
              outcome: "loss", rank: 2, metrics: {},
            }],
          }],
        });
      }
      return send({ state: { matchId }, persist: false, playerViews: Object.fromEntries(body.players.map(id => [id, {}])) });
    }).listen(Number(process.env.PORT));
  `;
}

test("verified package runs private Room integration with synthetic inputs", { skip: !locallySupported }, t => {
  const name = "RANDSEED_QUALITY_FIXTURE_SECRET";
  process.env[name] = "private-marker";
  t.after(() => delete process.env[name]);
  const [check] = fixture(t, server(1)).run();
  assert.equal(check.code, "QUALITY_ROOM_PASSED");
  assert.equal(check.status, "PASS");
  assert.match(check.message, /Target host UNVERIFIED/);
});

test("verified package reports the failing contract route without logs", { skip: !locallySupported }, t => {
  const [check] = fixture(t, server(2)).run();
  assert.equal(check.status, "FAIL");
  assert.equal(check.code, "QUALITY_ROOM_CONTRACT_FAILED");
  assert.match(check.message, /\/manifest/);
});

test("the selected Room probe compares the actual GET manifest with the gameplay profile", { skip: !locallySupported }, t => {
  const state = { gameplayMode: "state-based", actions: ["move"] };
  const realtime = { gameplayMode: "real-time" };
  const expected = { guardedHumanActionsVersion: 2, guardedHumanActions: ["move"] };
  const valid = fixture(t, server(1, expected)).run("build", ["room"], true, state);
  assert.equal(valid[0].code, "QUALITY_ROOM_PASSED");
  const mismatch = fixture(t, server(1)).run("build", ["room"], true, state);
  assert.equal(mismatch[0].code, "QUALITY_ROOM_GAMEPLAY_MANIFEST_MISMATCH");
  const strict = fixture(t, server(1, expected)).run("build", ["room"], true, realtime);
  assert.equal(strict[0].status, "FAIL");
  assert.equal(strict[0].code, "QUALITY_ROOM_GAMEPLAY_MANIFEST_MISMATCH");
});

function checkGuard(game, status, code) {
  const checks = game.lastReport.checks.filter(check => check.group === "guardV2");
  assert.deepEqual(checks.map(check => [check.status, check.code]), [[status, `QUALITY_GUARD_V2_MANIFEST_${code}`]]);
}

test("Guard v2 requires the version and a valid list in the staged response", { skip: !locallySupported }, t => {
  const list = { guardedHumanActions: ["move"] };
  const cases = [
    {},
    list,
    { ...list, guardedHumanActionsVersion: 1 },
    { ...list, guardedHumanActionsVersion: "2" },
    { guardedHumanActionsVersion: 2 },
    { guardedHumanActionsVersion: 2, guardedHumanActions: [] },
    { guardedHumanActionsVersion: 2, guardedHumanActions: ["move", "move"] },
    { guardedHumanActionsVersion: 2, guardedHumanActions: ["private-marker!"] },
  ];
  for (const manifest of cases) {
    const game = fixture(t, server(1, manifest));
    game.run("build", ["room", "guardV2"]);
    checkGuard(game, "FAIL", "MISMATCH");
    assert.equal(game.lastReport.fixes.some(fix => fix.code === "QUALITY_GUARD_LEGACY_REVIEW"), false);
  }
});

test("Guard v2 evidence and gameplay profile validation are independent", { skip: !locallySupported }, t => {
  const valid = { guardedHumanActionsVersion: 2, guardedHumanActions: ["move"] };
  const source = server(1, valid).replace('["move"]', '[...["move"]]');
  const game = fixture(t, source);
  for (const profile of [undefined, { gameplayMode: "state-based", actions: ["move"] }]) {
    assert.equal(game.run("build", ["room", "guardV2"], true, profile)[0].status, "PASS");
    checkGuard(game, "PASS", "PASSED");
  }
  const [mismatch] = game.run("build", ["room", "guardV2"], true, { gameplayMode: "real-time" });
  assert.equal(mismatch.code, "QUALITY_ROOM_GAMEPLAY_MANIFEST_MISMATCH");
  checkGuard(game, "PASS", "PASSED");
  assert.deepEqual(game.guardV2Actions, ["move"]);
});

test("the staged Guard v2 list is bounded, private and scoped to the current probe", { skip: !locallySupported }, t => {
  const actions = Array.from({ length: 64 }, (_, index) => `private_action_${index}`.padEnd(64, "_"));
  const manifest = { guardedHumanActionsVersion: 2, guardedHumanActions: actions };
  const game = fixture(t, server(1, manifest));
  const selected = ["room", "guardV2"];
  const build = () => {
    assert.equal(game.run("build", selected)[0].status, "PASS");
    checkGuard(game, "PASS", "PASSED");
    assert.deepEqual(game.guardV2Actions, actions);
    assert.doesNotMatch(JSON.stringify(game.lastReport), /private_action_/);
  };

  build();
  game.run("inspect", selected);
  checkGuard(game, "UNVERIFIED", "UNVERIFIED");
  assert.equal(game.guardV2Actions, undefined);

  build();
  assert.equal(game.run()[0].status, "PASS");
  assert.equal(game.guardV2Actions, undefined);

  build();
  writeFileSync(join(game.root, "build", "game.mjs"), server(1));
  game.run("build", selected);
  checkGuard(game, "FAIL", "MISMATCH");
  assert.equal(game.guardV2Actions, undefined);
});

test("legacy manifests remain valid and receive a migration finding", { skip: !locallySupported }, t => {
  const game = fixture(t, server(1, { guardedHumanActions: ["move"] }));
  assert.equal(game.run()[0].status, "PASS");
  assert.ok(!game.lastReport.checks.some(check => check.group === "guardV2"));
  const finding = buildFindings(game.lastReport).find(item => item.code === "QUALITY_GUARD_LEGACY_REVIEW");
  assert.equal(finding?.blocking, false);
  assert.equal(finding.file, "randseed.quality.json");
  for (const manifest of [{}, { guardedHumanActionsVersion: 2, guardedHumanActions: ["move"] }]) {
    const other = fixture(t, server(1, manifest));
    assert.equal(other.run()[0].status, "PASS");
    assert.ok(!other.lastReport.fixes.some(fix => fix.code === finding.code));
  }
});

test("unobserved Guard v2 manifests keep evidence unverified", t => {
  const game = fixture(t, "throw new Error('private-marker');");
  const selected = ["room", "guardV2"];
  for (const args of [["build", ["guardV2"]], ["inspect", selected], ["build", selected, false]]) {
    game.run(...args);
    checkGuard(game, "UNVERIFIED", "UNVERIFIED");
  }
  if (locallySupported) {
    const malformed = fixture(t, server(1).replace("response.end(JSON.stringify(body))",
      'response.end(request.url === "/manifest" ? "not JSON" : JSON.stringify(body))'));
    for (const target of [game, malformed]) {
      target.run("build", selected);
      checkGuard(target, "UNVERIFIED", "UNVERIFIED");
    }
  }
});

test("the staged probe reports terminal Result Unit roster failures with bounded guidance", { skip: !locallySupported }, t => {
  for (const variant of ["unknown-player", "wrong-match"]) {
    const game = fixture(t, server(1, {}, major, variant));
    const [check] = game.run();
    const { fixes } = game.lastReport;
    assert.equal(check.status, "FAIL");
    assert.equal(check.code, "QUALITY_ROOM_RESULT_ROSTER_MISMATCH");
    assert.match(check.message, /\/isGameOver/);
    assert.equal(fixes[0].code, check.code);
    assert.match(fixes[0].action, /assigned player IDs/);
    const finding = buildFindings(game.lastReport).find(item => item.code === check.code);
    assert.equal(finding.category, "CODE_RISK");
    assert.equal(finding.blocking, true);
    const guidance = guidanceFor(finding, game.lastReport);
    assert.deepEqual(guidance.verification.scenarios, ["cold-start", "clock"]);
    assert.doesNotMatch(JSON.stringify(guidance), /private-marker|synthetic-seat/);
  }
  const [valid] = fixture(t, server(1, {}, major, "valid")).run();
  assert.equal(valid.code, "QUALITY_ROOM_PASSED");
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

test("Room integration cannot load a dependency omitted from the backend package", { skip: !locallySupported }, t => {
  const game = fixture(t, 'import "./support.mjs";\n' + server(1));
  writeFileSync(join(game.root, "build", "support.mjs"), "export {};");
  const [check] = game.run();
  assert.equal(check.status, "UNVERIFIED");
  assert.equal(check.code, "QUALITY_ROOM_STARTUP_UNAVAILABLE");
});

test("the probe uses its own listener even while the declared port is occupied", { skip: !locallySupported }, async t => {
  let requests = 0;
  const unrelated = createServer((_request, response) => {
    requests += 1;
    response.end("unexpected");
  }).listen(0, "127.0.0.1");
  t.after(() => unrelated.close());
  await once(unrelated, "listening");
  const game = fixture(t, server(1));
  game.plan.backend.port = unrelated.address().port;
  assert.equal(game.run()[0].code, "QUALITY_ROOM_PASSED");
  assert.equal(requests, 0);
});

function expectRuntimeCheck(t, check, runtime, expectedMajor) {
  t.diagnostic(`${runtime}: ${check.code} (${check.message})`);
  if (check.code === "QUALITY_ROOM_PASSED") {
    assert.equal(check.status, "PASS");
    assert.ok(check.message.includes(`on Node.js ${expectedMajor}.`));
    assert.match(check.message, /Target host UNVERIFIED/);
    return;
  }
  assert.notEqual(major, expectedMajor, "The current matching interpreter must be used.");
  assert.equal(check.status, "UNVERIFIED");
  assert.equal(check.code, "QUALITY_ROOM_RUNTIME_UNSUPPORTED");
  assert.ok(check.message.includes(`declared backend runtime ${runtime}`));
  assert.ok(check.message.includes(`Node.js ${expectedMajor}`));
}

test("the Node aliases select the fixed game-server major", { skip: !locallySupported }, t => {
  const aliases = [["22", ["node", "nodejs", "nodejs-22", "node-22", "node22"]],
    ["24", ["nodejs-24", "node-24", "node24"]]];
  for (const [expectedMajor, runtimes] of aliases) {
    for (const runtime of runtimes) {
      const [check] = fixture(t, server(1, {}, expectedMajor), runtime).run();
      expectRuntimeCheck(t, check, runtime, expectedMajor);
    }
  }
});

test("an alternate runtime uses its major and never looks in the game PATH", { skip: !locallySupported }, t => {
  const expectedMajor = major === "22" ? "24" : "22";
  const runtime = `nodejs-${expectedMajor}`;
  const game = fixture(t, server(1, {}, expectedMajor), runtime);
  const bin = join(game.root, "build", "untrusted-bin");
  mkdirSync(bin);
  const names = ["node", `node${expectedMajor}`];
  for (const name of names) {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf 'selected' > "$0.ran"\nprintf 'v${expectedMajor}.0.0\\n'\n`, { mode: 0o755 });
  }
  const path = process.env.PATH;
  process.env.PATH = path ? `${bin}${delimiter}${path}` : bin;
  t.after(() => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  });
  assert.equal(game.run("inspect")[0].code, "QUALITY_ROOM_PACKAGE_UNAVAILABLE");
  expectRuntimeCheck(t, game.run()[0], runtime, expectedMajor);
  assert.deepEqual(readdirSync(bin).sort(), names);
});

test("unrecognized runtimes never fall back to the current interpreter", { skip: !locallySupported }, t => {
  for (const runtime of ["node-", "nodejs-", "nodejs22", "nodejs24", "nodejs-26", "dotnet-8"]) {
    const [check] = fixture(t, server(1), runtime).run();
    assert.equal(check.status, "UNVERIFIED");
    assert.equal(check.code, "QUALITY_ROOM_RUNTIME_UNSUPPORTED");
  }
});
