import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";

const CODE = "SOURCE_ROOM_PROFILE_REVIEW";
const OFFICIAL = 'import { RoomClient } from "@randseed/game-sdk";';
const ROSTER = `const room = new RoomClient({ onPlayersChanged(players) { store(players); } });
const me = room.getPlayers().find(player => player.playerId === room.allocation?.playerId);
const name = me?.displayName;`;

function inspect(t, files) {
  const root = mkdtempSync(join(tmpdir(), "randseed-profile-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  const report = { fixes: [] };
  inspectSource(root, { backend: {} }, report);
  return report.fixes.filter(fix => fix.code === CODE);
}

test("official RoomClient omissions are advisory and advice contains no profile values", t => {
  const privateValue = "local-display-name-do-not-echo";
  const [fix] = inspect(t, { "src/live.ts": `${OFFICIAL}
const room = new RoomClient({});
const unrelated = { displayName: "${privateValue}", avatarUrl: "https://example.invalid/${privateValue}" };
console.log(unrelated.avatarUrl, unrelated.displayName, room.getPlayers());` });
  assert.deepEqual([fix.kind, fix.code, fix.file, fix.line], ["warning", CODE, "src/live.ts", 2]);
  assert.match(fix.reason, /room roster, own room identity, optional displayName, optional avatarUrl, roster refresh/);
  assert.match(fix.action, /source alone cannot prove/);
  assert.doesNotMatch(JSON.stringify(fix), new RegExp(privateValue));
});

test("a named or namespace alias identifies real use and profile cues are reported separately", t => {
  for (const [declaration, construct] of [
    ['import { RoomClient as Client } from "@randseed/game-sdk";', "Client"],
    ['import * as SDK from "@randseed/game-sdk";', "SDK.RoomClient"],
  ]) {
    const [fix] = inspect(t, { "src/live.ts": `${declaration}\n${ROSTER.replace("RoomClient", construct)}` });
    assert.match(fix.reason, /for optional avatarUrl\./);
    assert.doesNotMatch(fix.reason, /own room identity|displayName|room roster|roster refresh/);
  }
});

test("does not infer profile problems for unrelated classes, uncalled imports, mocks or shadowed constructors", t => {
  assert.deepEqual(inspect(t, {
    "src/local.ts": 'import { RoomClient } from "./fake.js";\nnew RoomClient({});',
    "src/unreferenced.ts": OFFICIAL + '\nconst hint = "new RoomClient({})";',
    "src/comments.ts": '// ' + OFFICIAL + '\nnew RoomClient({});',
    "src/shadow.ts": OFFICIAL + '\nfunction f(RoomClient) { return new RoomClient({}); }',
    "src/mock/testAdapter.ts": OFFICIAL + '\nnew RoomClient({});',
    "src/barrel.ts": 'import { RoomClient } from "@randseed/game-sdk/mock";\nnew RoomClient({});',
  }), []);
});

test("complete roster cues suppress missing-source advice and do not emit a pass", t => {
  assert.deepEqual(inspect(t, {
    "src/live.ts": `${OFFICIAL}\n${ROSTER}`,
    "src/roster-view.ts": 'export function render(roster: RoomPlayer) { return roster.avatarUrl ?? "fallback"; }',
  }), []);
});

test("the retired official RuntimeClient request is distinguished from game-owned profile calls", t => {
  const files = {
    "src/runtime.ts": [
      'import { RuntimeClient as Runtime } from "@randseed/game-sdk";',
      "const runtime = new Runtime();",
      "player.getProfile();",
      "local.request('player.getProfile');",
      "runtime.request('player.getProfile');",
    ].join("\n"),
  };
  const [fix] = inspect(t, files);
  assert.deepEqual([fix.file, fix.line], ["src/runtime.ts", 5]);
  assert.match(fix.reason, /removed player\.getProfile method/);
  assert.match(fix.action, /Remove the retired request.*does not expose a pre-Room profile API/);
  assert.doesNotMatch(fix.action, /allocation\.playerId|join a Room/);
  files["src/runtime.ts"] = files["src/runtime.ts"].replace("runtime.request", "local.request");
  assert.deepEqual(inspect(t, files), []);
});
