import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const ACTION = "SOURCE_ROOM_ACTION_COVERAGE";
const buildOnly = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const RESULT = "SOURCE_ROOM_RESULT_ROSTER";
const HISTORY = "SOURCE_ROOM_HISTORY_READBACK";
const codes = new Set([ACTION, RESULT, HISTORY]);

function fixture(t, { backend = true, actions = ["move"], trustedBuild = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "randseed-room-coverage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(file, value) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  }
  write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write("dist/index.html", "<html><head></head><body></body></html>");
  if (!trustedBuild) {
    write("package.json", { name: "fixture", scripts: { build: "node forbidden.mjs" } });
    write("forbidden.mjs", 'import {writeFileSync} from "node:fs"; writeFileSync("ran.txt", "unexpected");');
  }
  write("randseed.gameplay.json", { gameplayMode: "state-based", actions });
  write("randseed.quality.json", { version: 1, targetObservationProtocol: 2 });
  if (backend) write("randseed.fullstack.json", {
    backend: { runtime: "nodejs-24", entrypoint: "server.mjs" }, room: { allocationPolicy: "matchmaking" },
  });
  return {
    write,
    commit() {
      const git = (...args) => {
        const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
          "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
        { cwd: root, encoding: "utf8" });
        assert.equal(result.status, 0, result.stderr);
      };
      git("init", "--quiet");
      git("add", "--all");
      git("commit", "-qm", "Local coverage fixture");
    },
    run(exit, { json = true, inspect = true } = {}) {
      const args = [cli, "preflight", ...(inspect ? ["--read-only"] : []), ...(json ? ["--json"] : [])];
      const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 15_000 });
      assert.ifError(result.error);
      assert.equal(result.status, exit, result.stdout);
      assert.equal(result.stderr, "");
      assert.equal(existsSync(join(root, "ran.txt")), false);
      return json ? JSON.parse(result.stdout) : result.stdout;
    },
  };
}

function installActions(game) {
  game.write("src/browser.ts", [
    'import { RoomClient } from "@randseed/game-sdk";',
    'const client = new RoomClient({ observationProtocol: 2 });',
    'client.sendAction({ type: "end_round" }); client.sendAction({ type: "offer_pause" });',
    'client.sendAction({ type: "open_help" });',
  ].join("\n"));
  game.write("server/input.ts", [
    "export function applyInput(state: State, action: Input) {",
    '  if (action.type === "end_round") { state.status = "done"; }',
    '  if (action.type === "offer_pause") { state.pauseRequested = true; }',
    '  if (action.type === "open_help") { return state.rules; }',
    "}",
  ].join("\n"));
}

function coverageFindings(report) {
  return report.findings.filter(item => codes.has(item.code));
}

function assertLinked(report, finding) {
  assert.equal(finding.category, "CODE_RISK");
  assert.equal(finding.blocking, true);
  assert.equal(finding.checkIndexes.length, 1);
  assert.equal(finding.fixIndexes.length, 1);
  const check = report.checks[finding.checkIndexes[0]];
  const fix = report.fixes[finding.fixIndexes[0]];
  assert.deepEqual([check.code, check.file, check.line], [fix.code, fix.file, fix.line]);
  assert.equal(check.status, "UNVERIFIED");
  return { check, fix };
}

test("read-only preflight preserves distinct unprofiled actions at the same location", t => {
  const game = fixture(t);
  installActions(game);
  const report = game.run(2);
  const findings = coverageFindings(report);
  assert.deepEqual(findings.map(finding => finding.code), [ACTION, ACTION]);
  assert.deepEqual(findings.map(finding => assertLinked(report, finding).fix.field), ["end_round", "offer_pause"]);
  for (const finding of findings) {
    const { check, fix } = assertLinked(report, finding);
    assert.equal(check.file, "src/browser.ts");
    assert.equal(check.line, 3);
    assert.equal(check.field, fix.field);
    assert.ok(check.message.includes(fix.field));
    assert.ok(finding.verification.scenarios.includes("clock"));
  }
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
  const output = game.run(2, { json: false });
  assert.match(output, /WARNING src\/browser\.ts:3 end_round \(SOURCE_ROOM_ACTION_COVERAGE\)/);
  assert.match(output, /WARNING src\/browser\.ts:3 offer_pause \(SOURCE_ROOM_ACTION_COVERAGE\)/);
  game.write("randseed.quality.json", { version: -1 });
  assert.ok(game.run(1).checks.some(check => check.status === "FAIL"));
});

test("profiled actions and frontend-only sources do not claim coverage defects", t => {
  for (const options of [{ actions: ["move", "end_round", "offer_pause"] }, { backend: false }]) {
    const game = fixture(t, options);
    installActions(game);
    assert.deepEqual(coverageFindings(game.run(2)), []);
  }
});

test("passing selected gameplay checks do not waive a trusted build's action coverage finding", buildOnly, t => {
  const game = fixture(t, { trustedBuild: true });
  installActions(game);
  game.write("build/server.mjs", "export {};");
  game.write("randseed.quality.json", { version: 1, capabilities: [], scenarios: ["clock"], targetObservationProtocol: 2 });
  game.write("fixture.mjs", `
    export const manifest = {
      title: "Trusted fixture", version: "1", minPlayers: 1, maxPlayers: 2, tickRateHz: 5,
      persistentTable: false, guardedHumanActionsVersion: 2, guardedHumanActions: ["move"],
    };
    export function dispatch(send) { send({ type: "move", action: "move", actionGuard: "fixture" }); }
  `);
  game.write("test/randseed/clock.test.mjs", `
    import { manifest, dispatch } from "../../fixture.mjs";
    export default ({ assert, gameplay }) => {
      assert.equal(gameplay.checkManifest(manifest), true);
      dispatch(payload => assert.equal(gameplay.checkAction("move", payload, "fixture"), true));
    };
  `);
  game.commit();
  const report = game.run(2, { inspect: false });
  assert.equal(report.scope, "build");
  assert.match(report.revision, /^[0-9a-f]{40}$/);
  for (const code of ["PACKAGE_ARCHIVE_READY", "QUALITY_SCENARIO_PASSED", "GAMEPLAY_LOCAL_MATCH"]) {
    assert.ok(report.checks.some(check => check.code === code && check.status === "PASS"), code);
  }
  assert.deepEqual(coverageFindings(report).map(f => assertLinked(report, f).fix.field), ["end_round", "offer_pause"]);
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
});

function installOutcomes(game, safe) {
  game.write("server/outcomes.ts", `
function createOpponent() {
  return { playerId: "private-synthetic-id", kind: "bot" };
}
function settleRound(round) {
  const participants = colors.flatMap(color => {
    const seat = round.seats[color];
    ${safe ? "if (!assignedRoster.has(seat.playerId)) return [];" : ""}
    return [{ playerId: seat.playerId }];
  });
  return [{ unitType: "round", participants }];
}
const callbacks = {
  init() { return { seats: { rival: createOpponent() } }; },
  tick(round) {
    return { state: round, resultUnits: settleRound(round) };
  },
};`);
  game.write("src/history.ts", `
import { fetchPlayerMatchHistory } from "@randseed/game-sdk";
export function refreshHistory(store) {
  fetchPlayerMatchHistory(scope)
    .then(page => store.patch({ history: mapRecords(page.items) }))
    .catch(${safe ? "error => store.patch({ historyError: error })" : "() => {}"});
}`);
}

test("the real CLI links roster and history source evidence without exposing source values", t => {
  const game = fixture(t);
  installOutcomes(game, false);
  const report = game.run(2);
  assert.doesNotMatch(JSON.stringify(report), /private-synthetic-id/);
  const findings = coverageFindings(report);
  assert.deepEqual(findings.map(item => item.code), [RESULT, HISTORY]);
  for (const finding of findings) {
    const { check } = assertLinked(report, finding);
    assert.equal(check.file, finding.code === RESULT ? "server/outcomes.ts" : "src/history.ts");
    assert.ok(check.line > 0);
    assert.ok(finding.verification.scenarios.includes("cold-start"));
  }
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));

  installOutcomes(game, true);
  assert.deepEqual(coverageFindings(game.run(2)), []);
});

test("coverage keeps paired evidence when optional source warnings fill the budget", t => {
  const game = fixture(t);
  installActions(game);
  installOutcomes(game, false);
  for (let index = 0; index < 45; index++) game.write(`src/auxiliary${index}.ts`, "\n".repeat(501));
  const report = game.run(2);
  assert.equal(report.fixes.filter(fix => fix.code.startsWith("SOURCE_")).length, 40);
  assert.deepEqual(new Set(coverageFindings(report).map(item => assertLinked(report, item).fix.code)), codes);
});
