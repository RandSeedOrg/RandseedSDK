import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { test } from "node:test";
import { probeLobbyEntry } from "../bin/quality-lobby-entry.mjs";
import { lobbyGame, supportedLocalRuntime } from "./quality-lobby-entry-fixture.mjs";

const BUILD = { skip: !supportedLocalRuntime };
const VECTOR = JSON.parse(readFileSync(new URL("../../protocol/fixtures/lobby-entry-v1.json", import.meta.url), "utf8"))
  .cases.find(test => test.name === "direct");

function lobbyCheck(report, status, code) {
  const checks = report.checks.filter(check => check.stage === "quality" && check.group === "lobbyEntry");
  assert.equal(checks.length, 1);
  const [check] = checks;
  assert.equal(check.status, status);
  assert.equal(check.code, code);
  const creatorFields = ({ status, stage, code }) => ({ status, stage, code });
  const creatorChecks = report.checks.map(creatorFields);
  assert.ok(creatorChecks.length <= 512);
  assert.ok(Buffer.byteLength(JSON.stringify(creatorChecks)) < 112 * 1024);
  assert.ok(creatorChecks.every(item => /^[A-Za-z0-9_-]{1,48}$/.test(item.stage) && /^[A-Z0-9_]{1,96}$/.test(item.code)));
  return check;
}

function assertRoomPassed(report) {
  assert.ok(report.checks.some(check => check.code === "QUALITY_ROOM_PASSED" && check.status === "PASS"));
}

for (const behavior of ["allowed", "denied"]) {
  test(`selected Lobby preflight checks the real Node SDK's ${behavior} decision`, BUILD, t => {
    const game = lobbyGame(t, { behavior });
    const report = game.run(0);
    assertRoomPassed(report);
    const check = lobbyCheck(report, "PASS", "QUALITY_LOBBY_ENTRY_PASSED");
    assert.match(check.message, /Target host and game rules UNVERIFIED/);
    assert.equal(game.count(), 1);
  });
}

for (const [behavior, code, calls] of [
  ["missing", "QUALITY_LOBBY_ENTRY_UNSUPPORTED", 0],
  ["malformed", "QUALITY_LOBBY_ENTRY_CONTRACT_FAILED", 1],
  ["failed", "QUALITY_LOBBY_ENTRY_CONTRACT_FAILED", 1],
]) {
  test(`selected Lobby preflight rejects a ${behavior} callback with P0 but preserves Room evidence`, BUILD, t => {
    const game = lobbyGame(t, { behavior });
    const report = game.run(1);
    assertRoomPassed(report);
    lobbyCheck(report, "FAIL", code);
    assert.ok(report.findings.some(finding => finding.code === code && finding.blocking && finding.priority === "P0"));
    assert.equal(game.count(), calls);
  });
}

test("a timed-out selected Lobby callback leaves P1 evidence incomplete", { ...BUILD, timeout: 30_000 }, t => {
  const game = lobbyGame(t, { behavior: "stalled" });
  const report = game.run(2);
  assertRoomPassed(report);
  const code = "QUALITY_LOBBY_ENTRY_UNVERIFIED";
  lobbyCheck(report, "UNVERIFIED", code);
  assert.ok(report.findings.some(finding => finding.code === code && finding.blocking && finding.priority === "P1"));
  assert.equal(game.count(), 1);
});

test("the selected Lobby probe preserves an ordinary Room failure without calling the callback", BUILD, t => {
  const game = lobbyGame(t, { behavior: "room-invalid" });
  const report = game.run(1);
  assert.ok(report.checks.some(check => check.code === "QUALITY_ROOM_CONTRACT_FAILED" && check.status === "FAIL"));
  lobbyCheck(report, "UNVERIFIED", "QUALITY_LOBBY_ENTRY_UNVERIFIED");
  assert.equal(game.count(), 0);
});

test("opt-out, read-only and missing prerequisites avoid the Lobby callback", BUILD, t => {
  const ordinary = lobbyGame(t, { behavior: "failed", capabilities: ["room"] });
  const room = ordinary.run(0);
  assertRoomPassed(room);
  assert.equal(room.checks.some(check => check.group === "lobbyEntry"), false);
  assert.equal(ordinary.count(), 0);

  const selected = lobbyGame(t, { behavior: "failed" });
  lobbyCheck(selected.run(2, ["--read-only"]), "UNVERIFIED", "QUALITY_LOBBY_ENTRY_UNVERIFIED");
  assert.equal(selected.count(), 0);

  const omittedRoom = lobbyGame(t, { behavior: "failed", capabilities: ["lobbyEntry"] });
  lobbyCheck(omittedRoom.run(2), "UNVERIFIED", "QUALITY_LOBBY_ENTRY_UNVERIFIED");
  assert.equal(omittedRoom.count(), 0);

  const staticGame = lobbyGame(t, { behavior: "static", capabilities: [] });
  assert.equal(staticGame.run(0).checks.some(check => check.group === "lobbyEntry"), false);
  assert.equal(staticGame.count(), 0);
});

test("the probe validates bounded HTTP JSON without leaking or interpreting the game's boolean", async () => {
  const { input, state } = VECTOR.request;
  const config = { players: [input.playerId], matchId: "synthetic-game" };
  const cases = [
    [200, '{"allowed":false}\n', "verified"],
    [200, '{"allowed": true}', "verified"],
    [200, '{"allowed": true,"extra":1}', "invalid"],
    [200, '{"allowed":"false"}', "invalid"],
    [200, "x".repeat(1025), "invalid"],
    [200, Buffer.from([0xff]), "invalid"],
    [404, "", "unsupported"],
    [500, "", "invalid"],
    [503, "", "unavailable"],
  ];
  for (const [statusCode, body, outcome] of cases) {
    const response = Readable.from([Buffer.from(body)]);
    response.statusCode = statusCode;
    const requests = [];
    const observed = await probeLobbyEntry(async (path, data) => {
      requests.push([path, data]);
      return response;
    }, config, state);
    assert.equal(observed, outcome);
    assert.deepEqual(requests, [["/authorizeLobbyEntry", { input: { playerId: input.playerId, reference: "0".repeat(32),
      operationId: "preflight:synthetic-game" }, state }]]);
  }
  let requested = false;
  const skipped = await probeLobbyEntry(async () => { requested = true; }, config, "x".repeat(1024 * 1024));
  assert.equal(skipped, "unavailable");
  assert.equal(requested, false);
});
