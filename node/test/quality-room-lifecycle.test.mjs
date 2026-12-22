import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";

const CONNECT = "SOURCE_ROOM_CONNECTION_REVIEW";
const ONLINE = "SOURCE_ROOM_ONLINE_REVIEW";
const SDK = 'import { RoomClient } from "@randseed/game-sdk";';
const CLIENT = `${SDK}\nconst client = new RoomClient({ observationProtocol: 2 });`;

function inspect(t, files) {
  const root = mkdtempSync(join(tmpdir(), "randseed-lifecycle-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  const report = { fixes: [], checks: [] };
  inspectSource(root, null, report);
  assert.deepEqual(report.checks, []);
  return report.fixes.filter(fix => fix.code === CONNECT || fix.code === ONLINE);
}

test("reviews Room warm-up and missing direct disconnect as source cues", t => {
  const fixes = inspect(t, {
    "src/join.ts": `${CLIENT}\nclient.connect();\nobserver.disconnect();`,
    "src/no-entry.ts": CLIENT,
    "src/warm.ts": `${CLIENT}\nclient.warm();\nother.connect();`,
    "src/shell.ts": 'import { RuntimeClient } from "@randseed/game-sdk";\nconst shell = new RuntimeClient({}); shell.connect();',
  });
  assert.deepEqual(fixes.map(fix => [fix.kind, fix.code, fix.file, fix.line]), [
    ["warning", CONNECT, "src/join.ts", 3], ["warning", CONNECT, "src/no-entry.ts", 2],
    ["warning", CONNECT, "src/warm.ts", 3],
  ]);
  assert.match(fixes[0].reason, /without a directly visible disconnect/);
  assert.match(fixes[1].reason, /no directly visible warm or connect/);
  assert.match(fixes[2].action, /on-demand play.*after the player's choice.*Warm only prepares capacity/);
});

test("follows a local wrapper alias and leaves exported connection ownership to its caller", t => {
  const fixes = inspect(t, {
    "src/local.ts": `${CLIENT}\nconst adapter = client;
client.warm();\nfunction start() { return adapter.connect(); }\nfunction stop() { adapter.disconnect(); }`,
    "src/wrapped.ts": `${SDK}\nexport const room = new RoomClient({ observationProtocol: 2 });\nroom.warm();`,
    "src/consumer.ts": 'import { room } from "./wrapped.js";\nroom.connect();\nroom.disconnect();',
    "src/factory.ts": `${SDK}\nfunction create() {\nconst room = new RoomClient({ observationProtocol: 2 });\nreturn room;\n}`,
    "src/unrelated.ts": 'import { RoomClient } from "./local.js";\nconst mock = new RoomClient({});\nmock.warm();',
  });
  assert.deepEqual(fixes, []);
});

test("identifies status-only input enablement while allowing a snapshot condition", t => {
  const suspect = `${SDK}
const room = new RoomClient({ observationProtocol: 2,
  onStatusChange(status) {
    if (status === "connected") setInputEnabled(true);
  },
});
room.connect();
room.disconnect();`;
  const fixes = inspect(t, {
    "src/ready.ts": suspect,
    "src/with-snapshot.ts": suspect.replace('status === "connected"', 'status === "connected" && freshSnapshot'),
    "test/example.ts": suspect,
  });
  assert.deepEqual(fixes.map(fix => [fix.file, fix.line]), [["src/ready.ts", 4]]);
  assert.match(fixes[0].action, /first authorized snapshot.*both connection and snapshot event orders/);
});

function statusCallback(lines) {
  return `${SDK}
const room = new RoomClient({ observationProtocol: 2,
  onStatusChange(status) {
${lines.join("\n")}
  },
});
room.connect();
room.disconnect();`;
}

test("checks later comparisons and accepts comments around the connected literal", t => {
  const fixes = inspect(t, {
    "src/later.ts": statusCallback([
      '    if (status === "connecting") setInputEnabled(true);',
      '    if (status === "connected" && freshSnapshot) setInputEnabled(true);',
      '    if (status === "connected") setInputEnabled(true);',
    ]),
    "src/block.ts": statusCallback([
      "    if (status === /* observed SDK state */ 'connected' /* before snapshot */) {",
      "      this.setCanAct(true);",
      "    }",
    ]),
    "src/line.ts": statusCallback([
      "    if (status === // observed SDK state",
      '      "connected" // before snapshot',
      "    ) setReady(true);",
    ]),
  });
  assert.deepEqual(fixes.map(fix => [fix.code, fix.file, fix.line]), [
    [CONNECT, "src/block.ts", 4], [CONNECT, "src/later.ts", 6], [CONNECT, "src/line.ts", 4],
  ]);
});

test("ignores status comparisons in comments and strings and checks only the callback parameter", t => {
  const source = statusCallback([
    '    // if (status === "connected") setReady(true);',
    '    const note = \'if (status === "connected") setReady(true);\';',
    '    if (status === /* === "connected") */ "idle") setReady(true);',
    '    if (status === "reconnecting" /* "connected" */) setReady(true);',
    '    if (otherStatus === "connected") setReady(true);',
    '    if (status === "connected" && freshSnapshot) setReady(true);',
  ]);
  const stringRhs = statusCallback([
    `    if (status === "=== 'connected')") setReady(true);`,
  ]);
  assert.deepEqual(inspect(t, { "src/decoy.ts": source, "src/string-rhs.ts": stringRhs }), []);
});

test("reviews a synthesized profile included in Room online rows across source files", t => {
  const ui = `const roster = lobby.onlinePlayers ?? [];
const ownRow = roster.find(row => row.playerId === myId) ?? (profile ? {
  playerId: profile.playerId, displayName: profile.displayName,
} : null);
const others = roster.filter(row => row.playerId !== myId);
const visible = ownRow ? [ownRow, ...others] : others;`;
  const fixes = inspect(t, {
    "src/adapter.ts": `${CLIENT}\nclient.connect();\nclient.disconnect();`,
    "src/board.tsx": ui,
    "src/actual.tsx": ui.replace("[ownRow, ...others]", "roster"),
    "src/mock/board.tsx": ui,
  });
  assert.deepEqual(fixes.map(fix => [fix.code, fix.file, fix.line]), [[ONLINE, "src/board.tsx", 2]]);
  assert.match(fixes[0].action, /unavailable roster evidence as unknown.*known empty and populated rosters/);
  assert.deepEqual(inspect(t, { "src/board.tsx": ui }), []);
});
