import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";

const code = "SOURCE_ROOM_GUARDED_ACTION_REVIEW";
const declared = 'export const manifest = { guardedHumanActions: ["move", "join_seat"] };';
const client = 'import { RoomClient as Client } from "@randseed/game-sdk";\n'
  + "const room = new Client({ observationProtocol: 2 });\n";

function scan(t, source, server = declared, backend = true, required = false) {
  const root = mkdtempSync(join(tmpdir(), "randseed-gameplay-source-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const [file, value] of [["src/browser/room.ts", source], ["server/manifest.ts", server]]) {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
  }
  const report = { checks: [], fixes: [] };
  inspectSource(root, { backend: backend ? {} : null }, report);
  assert.deepEqual(report.checks.map(check => [check.code, check.status]),
    required ? [["ROOM_GUARDED_ACTION_UNVERIFIED", "UNVERIFIED"]] : []);
  return report.fixes.filter(fix => fix.code === code);
}

test("a declared guarded action sent as type only gets path, line and repair guidance", t => {
  const [fix] = scan(t, client + 'room.sendAction({ type: "move", actionGuard: guard });', declared, true, true);
  assert.equal(fix.kind, "warning");
  assert.equal(fix.file, "src/browser/room.ts");
  assert.equal(fix.line, 3);
  assert.equal(fix.field, "data.action");
  assert.match(fix.action, /data\.actionGuard.*Preserve.*createGameplayAction.*unrelated/);
});

function adapter(insert = "") {
  return `import { RoomClient } from "@randseed/game-sdk";
class GameRoom {
  constructor(factory) {
    this.room = factory
      ? factory({ observationProtocol: 2 })
      : new RoomClient({ observationProtocol: 2 });
  }

  apply(input, guard) {
    const message = this.serialize(input, guard);
    return this.room.sendAction(message, input.actionId);
  }

  private serialize(input: Intent, guard?: string): JsonValue {
    const payload: Record<string, JsonValue> = { type: input.type };
    ${insert}
    if (guard) payload.actionGuard = guard;
    return payload;
  }
}`;
}

test("a locally traced SDK serializer receives exact field location and recognizes the repaired shape", t => {
  const source = adapter();
  const [fix] = scan(t, source);
  assert.equal(fix.line, source.split("\n").findIndex(line => line.includes("payload.actionGuard")) + 1);
  assert.deepEqual(scan(t, adapter("if (guard) payload.action = input.type;")), []);
  assert.deepEqual(scan(t, adapter('if (guard) payload["action"] = input.type;')), []);
  assert.deepEqual(scan(t, adapter("Object.assign(payload, extension);")), []);
});

test("unlisted legacy claims and unrelated, opaque or commented calls stay out of scope", t => {
  const unrelated = `
    room.sendAction({ type: "claim_coins", requestId: "synthetic-request", actionGuard: originalGuard });
    room.sendAction({ type: "move", action: "move", actionGuard: originalGuard });
    room.sendAction({ type: "move", "action": intent, actionGuard: originalGuard });
    room.sendAction({ type: "move", ...getFields() });
    room.sendAction(createGameplayAction(profile, "move", {}, originalGuard));
    other.sendAction({ type: "move", actionGuard: originalGuard });
    // room.sendAction({ type: "move", actionGuard: originalGuard });
    const message = 'room.sendAction({ type: "move", actionGuard: originalGuard });';
  `;
  assert.deepEqual(scan(t, client + unrelated), []);
  assert.deepEqual(scan(t, client + 'room.sendAction({ type: "move" });', "// " + declared), []);
  assert.deepEqual(scan(t, client + 'room.sendAction({ type: "move" });', declared, false), []);
  assert.deepEqual(scan(t, client.replace("@randseed/game-sdk", "unrelated-sdk") + unrelated), []);
});
