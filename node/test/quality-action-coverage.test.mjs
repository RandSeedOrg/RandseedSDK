import assert from "node:assert/strict";
import test from "node:test";
import { actionCoverage } from "../bin/quality-action-coverage.mjs";

function source(file, text) {
  const mask = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
  return { file, source: text, code: text.replace(mask, match => match.replace(/[^\r\n]/g, " ")) };
}

const wrapper = source("client/transport.ts", `
import { RoomClient as Client } from "@randseed/game-sdk";
import type { Intent as Submit } from "../shared/contracts";
class Bridge {
  start() {
    this.connection = options.test ? fixture() : new Client(options);
  }
  async submit(request: Submit) {
    const envelope = this.serialize(request);
    return this.connection.sendAction(envelope);
  }
}`);
const panel = source("ui/table.tsx", `
import type { Intent } from "../shared/contracts";
type Props = {
  dispatch: (table: string, choice: Intent) => void;
}
dispatch(table.id, { type: "forfeit" });
dispatch(table.id, { type: "move" });
dispatch(table.id, { type: "ranking" });
dispatch(table.id, { type: "again" });
fake({ type: "private_robot" });
// dispatch(table.id, { type: "commented" });
`);
const game = source("server/reducer.ts", `
import type { Intent as Inbound } from "../shared/contracts";
export function reduce(position: State, actor: string, input: Inbound) {
  const kind = input.type ?? input.action;
  if (kind === "forfeit") { position.phase = "over"; return true; }
  if (kind === "move") { position.ply = 1; return true; }
  if (kind === "ranking") { return position.phase; }
  if (kind === "again") { position.ready.push(actor); return true; }
  if (kind === "private_robot") { position.ply = 2; return true; }
  if (kind === "commented") { position.ply = 3; return true; }
}`);

const state = { gameplayMode: "state-based", actions: ["move"] };
const context = gameplay => ({ gameplay, serverSource: file => file.startsWith("server/") });
const check = (gameplay = state, extra = [wrapper, panel]) => actionCoverage([...extra, game], context(gameplay));

test("links a wrapped client intent by shared type to an authoritative mutation", () => {
  const [only, ...rest] = check();
  assert.deepEqual(rest, []);
  assert.equal(only.code, "SOURCE_ROOM_ACTION_COVERAGE");
  assert.equal(only.field, "forfeit");
  assert.equal(only.snapshot, panel);
  assert.equal(panel.source.slice(only.index, only.index + 36), 'dispatch(table.id, { type: "forfeit"');
  assert.match(only.action, /strict real-time.*clock.*authoritative receipt/);
});

test("declared state-based and real-time modes keep distinct intentional actions", () => {
  assert.deepEqual(check({ gameplayMode: "state-based", actions: ["forfeit", "move"] }), []);
  assert.deepEqual(check({ gameplayMode: "hybrid", actions: { "state-based": ["move"], "real-time": ["forfeit"] } }), []);
  assert.deepEqual(check({ gameplayMode: "real-time" }), []);
  assert.deepEqual(check(null), []);
});

test("unrelated UI payload types and unbound transports do not establish coverage findings", () => {
  const otherType = source(panel.file, panel.source.replace("../shared/contracts", "../other/contracts"));
  const fakeTransport = source(wrapper.file, wrapper.source.replace("@randseed/game-sdk", "./local"));
  const unrelatedTransport = source(wrapper.file, wrapper.source.replace("this.connection.sendAction(envelope)", "other.sendAction(envelope)"));
  for (const browser of [[wrapper, otherType], [fakeTransport, panel], [unrelatedTransport, panel], [panel]]) {
    assert.deepEqual(check(state, browser), []);
  }
});

test("recognizes direct sends to an official SDK and retains distinct call sites", () => {
  const direct = source("client/direct.ts", `
import { RoomClient } from "@randseed/game-sdk";
const instance = new RoomClient(settings);
instance.sendAction({ type: "forfeit" });
instance.sendAction({ type: "forfeit" });
instance.sendAction({ type: "ranking" });
instance.readyForNextMatch({ type: "private_robot" });
other.sendAction({ type: "private_robot" });
`);
  const evidence = check(state, [direct]);
  assert.deepEqual(evidence.map(item => item.field), ["forfeit", "forfeit"]);
  assert.notEqual(evidence[0].index, evidence[1].index);
});

test("static projects and reducer branches without authoritative mutations stay silent", () => {
  assert.deepEqual(actionCoverage([wrapper, panel, game], { gameplay: state, serverSource: () => false }), []);
  const queryOnly = source(game.file, game.source.replace('position.phase = "over";', 'const result = position.phase;'));
  assert.deepEqual(actionCoverage([wrapper, panel, queryOnly], context(state)), []);
});

test("pairs direct JavaScript dispatch with an untyped mutating reducer", () => {
  const client = source("client.js", `
import { RoomClient } from "@randseed/game-sdk";
const client = new RoomClient(options);
client.sendAction({ type: "finish" });
`);
  const readonly = source("server/reducer.js", `function reduce(board, actor, intent) {
    if (intent.type === "finish") { return board.ended; }
  }`);
  const mutating = source(readonly.file, readonly.source.replace("return board.ended;", "board.ended = true;"));
  assert.deepEqual(actionCoverage([client, readonly], context(state)), []);
  assert.deepEqual(actionCoverage([client, mutating], context(state)).map(item => item.field), ["finish"]);
});
