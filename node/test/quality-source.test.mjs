import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectSource } from "../bin/quality-source.mjs";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-source-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root,
    write(name, source) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    },
    scan(plan) {
      const report = { fixes: [] };
      inspectSource(root, plan, report);
      return report.fixes.map(({ code, file, line }) => [code, file, line]);
    },
  };
}

test("source warnings locate likely Room hazards and ignore unrelated code", t => {
  const game = fixture(t);
  game.write("server/game.ts", [
    "/* Date.now() and window.parent in a comment */",
    "export const game = {",
    "  async tick(",
    "    { serverTimeMs }: TickContext, state: GameState",
    "  ) {",
    "    const time = Date.now();",
    "    console.debug(",
    '      "This message mentions window.top", new Date(),',
    "    );",
    "    return time - serverTimeMs;",
    "  },",
    "  onPlayerJoin: async (id) => {",
    "    const page = await platform.data.list({ id });",
    "    return page;",
    "  },",
    "};",
    "async function unrelated() { await fetch(path); return Date.now(); }",
    'const example = "window.parent";',
    "const owner = object.window.parent;",
  ].join("\r\n"));
  game.write("src/App.tsx", "const Component = () => Date.now();\nconst frame = globalThis.window.parent;\n");
  game.write("src/ui/animation.ts", "const animation = {\n  tick() { return Date.now(); }\n};\n");
  const expected = [
    ["SOURCE_ROOM_WALL_CLOCK", "server/game.ts", 6],
    ["SOURCE_ROOM_AWAIT_IO", "server/game.ts", 13],
    ["SOURCE_SHELL_ESCAPE", "src/App.tsx", 2],
  ];
  assert.deepEqual(game.scan({ backend: {} }), expected);
  assert.deepEqual(game.scan({ backend: null }), expected);
});

test("source warnings omit output, vendor, test and unsupported paths and files", t => {
  const game = fixture(t);
  for (const file of ["custom/output/chunk.mjs", "dist/bundle.js", "node_modules/x/index.js",
    "vendor/lib.js", "src/generated/component.js", ".cache/source.js", "test/game.js",
    "src/game.spec.ts", "src/plugin.min.js", "src/unsafe\npath.js", "src/world.bundle.js"]) {
    game.write(file, "window.top;\n");
  }
  game.write("src/generated-header.js", "// @generated game client\nwindow.parent;\n");
  game.write("src/oversize.js", "window.top;\n".repeat(25_000));
  game.write("src/binary.js", Buffer.from("window.top;\0"));
  game.write("src/large.js", "export {};\n".repeat(501));
  symlinkSync("large.js", join(game.root, "src", "linked.js"));
  symlinkSync("src", join(game.root, "linked"), "dir");
  assert.deepEqual(game.scan({ frontend: "./custom/output/" }), [["SOURCE_FILE_LENGTH", "src/large.js", 501]]);
});

test("preflight reports source locations in both formats without running game code", t => {
  const game = fixture(t);
  game.write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  game.write("index.html", "<html><head></head></html>");
  game.write("package.json", JSON.stringify({ scripts: { build: "touch executed-marker" } }));
  game.write("src/main.js", "// ignored window.top\nconst source = window.parent;\n");
  const run = (...args) => spawnSync(process.execPath, [cli, "preflight", "--read-only", ...args],
    { cwd: game.root, encoding: "utf8" });
  const json = run("--json");
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout);
  const [fix] = report.fixes.filter(item => item.code === "SOURCE_SHELL_ESCAPE");
  assert.deepEqual([fix.kind, fix.file, fix.line], ["warning", "src/main.js", 2]);
  assert.match(fix.action, /documented browser SDK/);
  assert.doesNotMatch(json.stdout, /const source =/);
  assert.match(run().stdout, /WARNING src\/main.js:2 \(SOURCE_SHELL_ESCAPE\)/);
  assert.equal(existsSync(join(game.root, "executed-marker")), false);
});

test("a build scans the committed source and does not replace artifact validation", {
  skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)),
}, t => {
  const game = fixture(t);
  game.write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  game.write("index.html", "<html><head></head></html>");
  game.write("src/main.js", "const embedded = window.top;\n");
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: game.root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  }
  git("init", "--quiet");
  git("add", "-A");
  git("-c", "user.name=Source Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Source fixture");
  game.write("src/main.js", "const embedded = false;\n");
  const result = spawnSync(process.execPath, [cli, "preflight", "--json"], { cwd: game.root, encoding: "utf8" });
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  const report = JSON.parse(result.stdout);
  assert.ok(report.fixes.some(fix => fix.kind === "warning" && fix.code === "SOURCE_SHELL_ESCAPE"));
  assert.ok(report.checks.some(check => check.status === "FAIL" && check.code === "BROWSER_SHELL_ESCAPE"));
});

test("typed Room signatures preserve awaited call and fallback clock locations", t => {
  const game = fixture(t);
  game.write("server/session.ts", [
    "export const room = {",
    "  async tick(ctx: TickContext, { state }: Frame): Promise<Result<{ count: number }>> {",
    "    const loaded = await this.platform.data.query<Record>(params);",
    "    await this.platform.data.put<Record>({ count: loaded.length });",
    "    const savedAtMs = ctx.serverTimeMs ?? Date.now();",
    "    const uncalled = async () => { await fetch(route); };",
    "    logger.debug(Date.now());",
    "    return { savedAtMs, state };",
    "  },",
    "  onPlayerJoin: async (seat: Seat): { seated: boolean } => {",
    "    await this.platform.data.get<Seat>(seat.id); await data.get(seat.id);",
    "    return { seated: true };",
    "  },",
    "};",
    "async function other() {",
    "  await fetch(route);",
    "}",
  ].join("\n"));
  game.write("src/animation.ts", "export async function tick(): Promise<void> { await fetch(route); }");
  game.write("src/components/gamePanel.ts", "export function tick(): number { return Date.now(); }");
  assert.deepEqual(game.scan({ backend: {} }), [
    ["SOURCE_ROOM_WALL_CLOCK", "server/session.ts", 5],
    ["SOURCE_ROOM_AWAIT_IO", "server/session.ts", 3],
    ["SOURCE_ROOM_AWAIT_IO", "server/session.ts", 4],
    ["SOURCE_ROOM_AWAIT_IO", "server/session.ts", 11],
  ]);
});

test("malformed and oversized signatures do not consume subsequent callbacks", t => {
  const game = fixture(t);
  const long = Array.from({ length: 80 }, (_, index) => `argument${index}: FixtureArgument`).join(",\n");
  game.write("server/session.ts", [
    "async function tick(ctx): Promise<Frame;", "const irrelevant = { time: Date.now() };",
    `async function tick(${long}) { return Date.now(); }`,
    "async function onPlayerJoin(id): Promise<void> { await data.get(id); }",
  ].join("\n"));
  assert.deepEqual(game.scan(), [["SOURCE_ROOM_AWAIT_IO", "server/session.ts", 83]]);
});

test("await analysis follows bounded local functions and typed relative imports", t => {
  const game = fixture(t);
  game.write("server/room.ts", `
import { refresh as update } from "./updates.ts";
import { Store as Repository } from "./store.ts";
import { ping } from "./safe.ts";
import { ignore } from "../generated/skip.ts";
function makeRoom(storage: Repository) {
  return {
    async tick(): Promise<void> {
      await update(storage);
      await storage.save({ id: "demo" });
      await local();
      await ping();
      await cycleA();
      await ignore();
      if (false) { const localAlias = ping; await localAlias(); }
    },
  };
}
async function local() { await fetch("/example"); }
async function cycleA() { await cycleB(); }
async function cycleB() { await cycleA(); }
`);
  game.write("server/updates.ts", `
import type { Store } from "./store.ts";
export async function refresh(storage: Store): Promise<void> { await storage.list(); }
`);
  game.write("server/store.ts", `
export class Store {
  async list(): Promise<{ size: number }> { await this.platform.data.query<Item>({}); }
  async save(input: { id: string }): Promise<void> { await this.platform.data.put<Item>(input); }
}
`);
  game.write("server/safe.ts", "export async function ping() {}");
  game.write("server/unrelated.ts", "export async function ping() { await fetch('/example'); }");
  game.write("generated/skip.ts", "export async function ignore() { await fetch('/example'); }");
  assert.deepEqual(game.scan(), [9, 10, 11].map(line => ["SOURCE_ROOM_AWAIT_IO", "server/room.ts", line]));
});

test("type ambiguity, shadowed and excluded helpers do not add Room advice", t => {
  const game = fixture(t);
  game.write("server/room.ts", `
import { update } from "./helpers.ts";
async function onPlayerJoin(storage: Unknown) {
  const update = () => {};
  await update();
  await storage.query();
}
`);
  game.write("server/helpers.ts", "export async function update() { await fetch('/example'); }");
  assert.deepEqual(game.scan(), []);
});

test("Room review suggests scenario coverage at SDK and server source locations", t => {
  const game = fixture(t);
  game.write("src/session.ts", [
    'import { RoomClient as Client } from "@randseed/game-sdk";',
    "const client = new Client({",
    "  onStatusChange: status => { setStatus(status); },",
    "  onSnapshot: snapshot => { render(snapshot); },",
    "});",
  ].join("\n"));
  game.write("server/room.ts", [
    "export function advance(frame: Frame): number {",
    "  if (frame.serverTimeMs != null) return frame.serverTimeMs! - previous;",
    "  return frame.elapsedSeconds - prior;",
    "}",
    "  function tick() {",
    "    const resultUnits = getResults();",
    "    queue.enqueueSettlement(command);",
    "    return { resultUnits };",
    "  }",
  ].join("\n"));
  assert.deepEqual(game.scan({ backend: {} }), [
    ["SOURCE_ROOM_OBSERVATION_REVIEW", "src/session.ts", 2],
    ["SOURCE_ROOM_CONNECTION_REVIEW", "src/session.ts", 2],
    ["SOURCE_ROOM_CLOCK_REVIEW", "server/room.ts", 2],
    ["SOURCE_ROOM_SETTLEMENT_REVIEW", "server/room.ts", 7],
    ["SOURCE_ROOM_RECONNECT_REVIEW", "src/session.ts", 3],
    ["SOURCE_ROOM_PROFILE_REVIEW", "src/session.ts", 2],
  ]);
  assert.deepEqual(game.scan(), [
    ["SOURCE_ROOM_OBSERVATION_REVIEW", "src/session.ts", 2],
    ["SOURCE_ROOM_CONNECTION_REVIEW", "src/session.ts", 2],
    ["SOURCE_ROOM_PROFILE_REVIEW", "src/session.ts", 2],
  ]);
});

test("unpaired or unrelated callback and clock names do not suggest Room coverage", t => {
  const game = fixture(t);
  game.write("src/client/widgets.ts", [
    'import { RoomClient } from "./local.ts";',
    "const view = new RoomClient({ onStatusChange() {}, onSnapshot() {} });",
  ].join("\n"));
  game.write("server/room.ts", [
    "export function mixed(frame: Frame, unrelated: Other): number {",
    "  // return frame.elapsedSeconds - prior;",
    "  return (frame.serverTimeMs - previous) + (unrelated.elapsedSeconds - prior);",
    "}",
    "function tick() { queue.scheduleSettlement({}); }",
  ].join("\n"));
  assert.deepEqual(game.scan({ backend: {} }), []);
});
