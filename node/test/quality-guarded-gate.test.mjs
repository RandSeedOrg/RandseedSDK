import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const GATE = "ROOM_GUARDED_ACTION_UNVERIFIED";
const FIX = "SOURCE_ROOM_GUARDED_ACTION_REVIEW";
const CLIENT = 'import { RoomClient as Client } from "@randseed/game-sdk";\n'
  + "const room = new Client({ observationProtocol: 2 });\n";
const OLD = CLIENT + 'room.sendAction({ type: "move", actionGuard: "fixture-guard" });\n';
const FIXED = OLD.replace('type: "move",', 'type: "move", action: "move",');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-guarded-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, text) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  function git(...args) {
    const child = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
    return child.stdout.trim();
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  save("build/server.mjs", 'throw new Error("Source executed during inspection");\n');
  save("server/manifest.ts", 'export const manifest = { guardedHumanActions: ["move"] };\n');
  save("randseed.fullstack.json", JSON.stringify({
    backend: { runtime: "nodejs-24", entrypoint: "build/server.mjs" }, room: { allocationPolicy: "matchmaking" },
  }));
  return {
    root, save, source: source => save("src/browser/room.ts", source),
    commit() {
      git("add", "-A");
      git("-c", "user.name=Guard Fixture", "-c", "user.email=guard@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "--quiet", "-m", "Guard fixture");
      return git("rev-parse", "HEAD");
    },
    run(status, ...flags) {
      const result = spawnSync(process.execPath, [CLI, "preflight", "--json", ...flags], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, status, result.error?.message ?? result.stdout);
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout);
    },
  };
}

function expectGate(report, line = 3) {
  const check = report.checks.find(item => item.code === GATE);
  assert.equal(check?.status, "UNVERIFIED");
  assert.match(check.message, /static evidence/);
  const fix = report.fixes.find(item => item.code === FIX && item.line === line);
  assert.equal(fix?.file, "src/browser/room.ts");
  assert.equal(fix.field, "data.action");
  assert.match(fix.action, /original data\.actionGuard.*Preserve.*stale-state Guard.*action ID.*rerun/);
}

test("a legacy project needs guarded action evidence even with a verified build", BUILD, t => {
  const game = fixture(t);
  game.source(OLD);
  const baseline = game.commit();
  expectGate(game.run(2, "--read-only"));
  assert.equal(existsSync(join(game.root, "node_modules")), false);
  game.source(FIXED);
  const build = game.run(2);
  assert.equal(build.revision, baseline);
  assert.ok(build.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY" && check.status === "PASS"));
  expectGate(build);
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
  const repaired = game.commit();
  assert.equal(game.run(0).revision, repaired);
});

test("strong guarded evidence survives other source warnings and a failed test still exits 1", BUILD, t => {
  const game = fixture(t);
  game.source(OLD);
  for (let i = 0; i < 44; i++) {
    game.save(`src/a${i}.ts`, 'import { RoomClient } from "@randseed/game-sdk";\nnew RoomClient({});\n');
  }
  game.save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: [], scenarios: ["version-build"] }));
  game.save("test/randseed/version-build.test.mjs", "export default ({assert}) => assert.equal(1, 2);\n");
  game.commit();
  expectGate(game.run(2, "--read-only"));
  const result = game.run(1);
  expectGate(result);
  assert.ok(result.checks.some(check => check.code === "QUALITY_SCENARIO_FAILED"));
  game.save("test/randseed/version-build.test.mjs", "export default ({assert}) => assert.equal(1, 1);\n");
  game.commit();
  const passed = game.run(2);
  expectGate(passed);
  assert.ok(passed.checks.some(check => check.group === "version-build" && check.status === "PASS"));
});

test("comments, dead branches, unrelated operations and ambiguous payloads cannot block", t => {
  const game = fixture(t);
  game.source(CLIENT + `
    if (false) { room.sendAction({ type: "move", actionGuard: guard }); }
    // room.sendAction({ type: "move", actionGuard: guard });
    mock.sendAction({ type: "move", actionGuard: guard });
    room.sendAction({ type: "claim_refill", actionGuard: guard });
    room.sendAction({ type: "move", ...extension, actionGuard: guard });
    room.sendAction({ type: "move", [actionField]: name, actionGuard: guard });
    room.sendAction({ type: "move", actionGuard: undefined });
  `);
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
});

test("a traced serializer needs its actual guarded set to overlap the server manifest", t => {
  const game = fixture(t);
  const source = `import { RoomClient } from "@randseed/game-sdk";
import { Guarded as NeedsGuard } from "./intents";
class Adapter {
  constructor() {
    this.room = new RoomClient({ observationProtocol: 2 });
  }
  send(intent) {
    const known = NeedsGuard.has(intent.type);
    const guard = known ? intent.originalGuard : undefined;
    const data = this.message(intent, guard);
    return this.room.sendAction(data, intent.id);
  }
  message(intent, guard) {
    const otherObject = { action: "unrelated" };
    const result = { type: intent.type };
    if (guard) result.actionGuard = guard;
    return result;
  }
}`;
  game.source(source);
  game.save("src/browser/intents.ts", 'export const Guarded = new Set<string>(["claim_refill"]);\n');
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
  game.save("src/browser/intents.ts", 'export const Guarded = new Set<string>(["move"]);\n');
  expectGate(game.run(2, "--read-only"), 16);
  game.source(source.replace("if (guard) result.actionGuard = guard;", 'if (guard) { result["action"] = intent.type; result.actionGuard = guard; }'));
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
});
