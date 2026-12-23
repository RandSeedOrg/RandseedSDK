import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const SCENARIOS = ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-report-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = (path, text) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  return {
    save,
    remove: path => rmSync(join(root, path)),
    run(status, ...flags) {
      const result = spawnSync(process.execPath, [CLI, "preflight", ...flags], {
        cwd: root, encoding: "utf8", timeout: 20_000,
      });
      assert.ifError(result.error);
      assert.equal(result.stderr, "");
      assert.equal(result.status, status, result.stdout);
      return flags.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
    },
  };
}

test("read-only reports keep source advice separate from the six grouped scenario skips", t => {
  const game = fixture(t);
  game.save("randseed.fullstack.json", JSON.stringify({ backend: { runtime: "nodejs-24", entrypoint: "server.mjs" } }));
  game.save("package.json", JSON.stringify({ name: "sample-game", scripts: { build: "exit 99" } }));
  game.save("package-lock.json", JSON.stringify({ name: "sample-game", lockfileVersion: 3, packages: { "": { name: "sample-game" } } }));
  game.save("bun.lock", "");
  game.save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: ["room"], scenarios: SCENARIOS }));
  for (const id of SCENARIOS) game.save(`test/randseed/${id}.test.mjs`, "throw new Error('must not execute');");
  game.save("server/game.ts", `export function advance(frame: Frame): number {
  if (frame.serverTimeMs != null) return frame.serverTimeMs! - previous;
  return frame.elapsedSeconds - prior;
}
function tick() {
  const resultUnits = getResults();
  queue.enqueueSettlement(command);
  return { resultUnits };
}`);
  const report = game.run(2, "--read-only", "--json");
  assert.equal(report.scope, "inspect");
  assert.equal(report.revision, null);
  assert.equal(report.findings.filter(item => item.code === "QUALITY_SCENARIO_NOT_RUN").length, 1);
  const grouped = report.findings.find(item => item.code === "QUALITY_SCENARIO_NOT_RUN");
  assert.equal(grouped.category, "READ_ONLY_SKIPPED");
  assert.deepEqual(grouped.groups, SCENARIOS);
  assert.deepEqual(grouped.checkIndexes.map(index => report.checks[index].group), SCENARIOS);
  assert.equal(grouped.fixIndexes.length, SCENARIOS.length);
  assert.deepEqual(grouped.verification.scenarios, SCENARIOS);
  assert.equal(report.findings.find(item => item.code === "MIXED_LOCKFILES")?.category, "CONFIG_WARNING");
  for (const code of ["SOURCE_ROOM_CLOCK_REVIEW", "SOURCE_ROOM_SETTLEMENT_REVIEW"]) {
    const source = report.findings.find(item => item.code === code);
    assert.equal(source.category, "CODE_RISK");
    assert.equal(source.priority, "P1");
    assert.equal(source.blocking, false);
    assert.equal(source.file, "server/game.ts");
    assert.ok(source.line > 0);
  }
  const preview = report.findings.find(item => item.category === "PREVIEW_REQUIRED");
  assert.equal(preview.blocking, false);
  assert.deepEqual(preview.checkIndexes, []);
  assert.equal(preview.verification.command, undefined);

  const text = game.run(2, "--read-only");
  assert.equal(text.match(/^READ_ONLY_SKIPPED .+ QUALITY_SCENARIO_NOT_RUN$/gm)?.length, 1);
  assert.doesNotMatch(text, /^WARNING .+\(QUALITY_SCENARIO_NOT_RUN\)$/m);
  assert.match(text, /CODE_RISK P1 \(advisory\) SOURCE_ROOM_CLOCK_REVIEW server\/game\.ts:\d+\nWARNING server\/game\.ts:\d+ \(SOURCE_ROOM_CLOCK_REVIEW\)/);
  for (const id of SCENARIOS) {
    assert.ok(text.includes(`UNVERIFIED quality/${id} (QUALITY_SCENARIO_NOT_RUN)`));
    assert.ok(text.includes(`test/randseed/${id}.test.mjs`));
  }
});

test("a missing trusted Git revision stays a build blocker without a read-only fallback", BUILD, t => {
  const report = fixture(t).run(2, "--json");
  assert.equal(report.scope, "build");
  assert.equal(report.revision, null);
  const environment = report.findings.find(item => item.code === "GIT_REVISION_UNAVAILABLE");
  assert.equal(environment.category, "ENVIRONMENT_BLOCKED");
  assert.equal(environment.blocking, true);
  assert.ok(!report.findings.some(item => ["READ_ONLY_SKIPPED", "PREVIEW_REQUIRED"].includes(item.category)));
  const stages = ["workflow", "install", "frontend", "backend", "package"];
  assert.deepEqual(report.checks.filter(check => check.code === "PREREQUISITE_UNAVAILABLE").map(check => check.stage), stages);
  const skipped = report.findings.filter(item => item.code === "PREREQUISITE_UNAVAILABLE");
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].category, "VALIDATION_REQUIRED");
  assert.deepEqual(skipped[0].checkIndexes.map(index => report.checks[index].stage), stages);
});

test("an unverified legacy workflow retains its generic fallback without counting it twice", t => {
  const game = fixture(t);
  game.save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 18\n");
  const report = game.run(2, "--read-only", "--json");
  assert.ok(report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
  assert.ok(report.findings.some(item => item.code === "WORKFLOW_V18_LEGACY" && item.blocking));
  assert.ok(!report.findings.some(item => item.code === "REVIEW_CHECK" || item.category === "PREVIEW_REQUIRED"));
});

test("selected SDK pin failures link the actual fixes and retain both dependency sites", t => {
  const game = fixture(t);
  const source = "github:RandSeedOrg/RandseedSDK#";
  const dependencies = { "@randseed/game-sdk": "^1.0.0", "@randseed/server-sdk": source + "a".repeat(40) };
  game.save("package.json", JSON.stringify({ name: "fixture", dependencies, scripts: { build: "exit 99" } }));
  game.save("package-lock.json", JSON.stringify({ name: "fixture", lockfileVersion: 3, packages: {
    "": { name: "fixture", dependencies },
    "node_modules/@randseed/server-sdk": { resolved: source + "b".repeat(40) },
  } }));
  game.save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: ["sdk"], scenarios: ["version-build"] }));
  game.save("test/randseed/version-build.test.mjs", "throw new Error('must not execute');");
  const selected = game.run(1, "--read-only", "--json");
  const fixCodes = ["SDK_PIN_REQUIRED", "SDK_LOCK_PIN_MISMATCH"];
  const gated = selected.findings.filter(item => item.code === "SDK_PIN_MISMATCH");
  assert.deepEqual(gated.map(item => item.file), ["package.json", "package-lock.json"]);
  assert.deepEqual(gated.map(item => item.priority), ["P0", "P0"]);
  assert.deepEqual(gated.flatMap(item => item.fixIndexes.map(index => selected.fixes[index].code)), fixCodes);
  assert.ok(!selected.findings.some(item => fixCodes.includes(item.code)));

  game.remove("randseed.quality.json");
  const advisory = game.run(0, "--read-only", "--json");
  assert.deepEqual(advisory.findings.filter(item => fixCodes.includes(item.code))
    .map(item => [item.code, item.blocking]), fixCodes.map(code => [code, false]));
});
