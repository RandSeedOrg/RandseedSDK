import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectQuality } from "../bin/quality-plan.mjs";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const configPath = "randseed.quality.json";
const scenario = "test/randseed/cold-start.test.mjs";
const config = { version: 1, capabilities: [], scenarios: ["cold-start"] };
const buildOnly = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "randseed-quality-fixture-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  function write(path, data, options) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data, options);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write("index.html", "<html><head></head></html>");
  return {
    cwd, write,
    config: (value = config) => write(configPath, JSON.stringify(value)),
    commit() {
      git("init", "--quiet");
      git("add", "-A");
      git("-c", "user.name=Quality Test", "-c", "user.email=test@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Quality fixture");
    },
    run(status, ...flags) {
      const env = { ...process.env, PATH: `${join(cwd, "tools")}:${process.env.PATH}` };
      const result = spawnSync(process.execPath, [cli, "preflight", ...flags], { cwd, env, encoding: "utf8" });
      assert.equal(result.stderr, "");
      assert.equal(result.status, status, result.stdout);
      return flags.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
    },
  };
}

test("an unconfigured game preserves the exit status and shows unverified gameplay", t => {
  const game = fixture(t);
  const report = game.run(0, "--read-only", "--json");
  const quality = report.checks.find(check => check.stage === "quality");
  assert.equal(quality.status, "N/A");
  assert.equal(quality.code, "QUALITY_NOT_CONFIGURED");
  assert.deepEqual(report.fixes, []);
  assert.match(game.run(0, "--read-only"), /N\/A quality\/config .*Local gameplay remains unverified/);
});

test("quality inspection rejects invalid schema and redacts supplied values", t => {
  const game = fixture(t);
  for (const value of [null, [], { ...config, version: 2 }, { ...config, run: "private-marker" },
    { ...config, scenarios: [] }, { ...config, scenarios: ["cold-start", "cold-start"] },
    { ...config, scenarios: ["../../private-marker"] }, { ...config, capabilities: ["sdk", "sdk"] },
    { ...config, capabilities: ["private-marker"] }, { ...config, room: {} },
    { ...config, capabilities: ["room"], room: { options: [] } },
    { ...config, capabilities: ["room"], room: { players: ["seat-a", "seat-a"] } }]) {
    game.config(value);
    const report = game.run(1, "--read-only", "--json");
    assert.ok(report.checks.some(check => check.code === "QUALITY_CONFIG_INVALID"));
    assert.doesNotMatch(JSON.stringify(report), /private-marker/);
  }
  game.write(configPath, " ".repeat(16 * 1024) + JSON.stringify(config));
  assert.ok(game.run(1, "--read-only", "--json").checks.some(check => check.code === "QUALITY_CONFIG_INVALID"));
});

test("allows a target-only declaration or a complete quality plan with a numeric target", t => {
  const game = fixture(t);
  for (const targetObservationProtocol of [1, 2]) {
    game.config({ version: 1, targetObservationProtocol });
    const report = { checks: [], fixes: [] };
    const quality = inspectQuality(game.cwd, report);
    assert.equal(quality.targetObservationProtocol, targetObservationProtocol);
    assert.deepEqual(quality.capabilities, []);
    assert.deepEqual(quality.scenarios, []);
    assert.ok(report.checks.some(check => check.status === "N/A" && check.code === "QUALITY_NOT_CONFIGURED"));

    game.config({ ...config, targetObservationProtocol });
    const checks = { checks: [], fixes: [] };
    assert.deepEqual(inspectQuality(game.cwd, checks).scenarios, ["cold-start"]);
    assert.ok(!checks.checks.some(check => check.code === "QUALITY_NOT_CONFIGURED"));
  }
});

test("rejects invalid targets and incomplete plans even when a target is present", t => {
  const game = fixture(t);
  for (const value of [
    ...[null, 0, 3, "1", "2", true, []].map(targetObservationProtocol => ({ version: 1, targetObservationProtocol })),
    { version: 1, targetObservationProtocol: 1, capabilities: [] },
    { version: 1, targetObservationProtocol: 2, scenarios: ["cold-start"] },
    { version: 1, targetObservationProtocol: 1, room: {} },
    { ...config, targetObservationProtocol: 2, scenarios: [] },
  ]) {
    game.config(value);
    const report = { checks: [], fixes: [] };
    assert.equal(inspectQuality(game.cwd, report), null);
    assert.ok(report.checks.some(check => check.code === "QUALITY_CONFIG_INVALID"));
  }
});

test("read-only inspects Room settings and scenario presence without running code", t => {
  const game = fixture(t);
  game.config({ ...config, capabilities: ["room"], room: { players: ["seat-a"], options: { speed: 1 } } });
  assert.ok(game.run(2, "--read-only", "--json").fixes.some(fix =>
    fix.code === "QUALITY_SCENARIO_UNAVAILABLE" && fix.file === scenario));
  game.write(scenario, "throw new Error('test must not run');");
  assert.match(game.run(2, "--read-only"), /UNVERIFIED quality\/cold-start \(QUALITY_SCENARIO_NOT_RUN\)/);
  rmSync(join(game.cwd, "test"), { recursive: true });
  symlinkSync(".", join(game.cwd, "test"));
  assert.ok(game.run(1, "--read-only", "--json").checks.some(check => check.code === "QUALITY_SCENARIO_PATH_INVALID"));
  rmSync(join(game.cwd, configPath));
  symlinkSync("index.html", join(game.cwd, configPath));
  assert.ok(game.run(1, "--read-only", "--json").checks.some(check => check.code === "QUALITY_CONFIG_INVALID"));
});

test("build ignores a scenario present only in the working copy", buildOnly, t => {
  const game = fixture(t);
  game.config();
  game.commit();
  game.write(scenario, "export {};");
  const report = game.run(2, "--json");
  assert.ok(report.checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
  assert.ok(report.checks.some(check => check.code === "QUALITY_SCENARIO_UNAVAILABLE"));
});

test("build fails invalid config before scripts and keeps missing evidence", buildOnly, t => {
  const game = fixture(t);
  game.write("package.json", JSON.stringify({ scripts: { build: "echo fixture" } }));
  const marker = join(game.cwd, "npm-ran");
  game.write("tools/npm", `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o700 });
  game.config({ ...config, scenarios: ["private-marker"] });
  game.commit();
  assert.ok(game.run(1, "--json").checks.some(check => check.code === "QUALITY_CONFIG_INVALID"));
  assert.equal(existsSync(marker), false);
  game.config();
  game.commit();
  const report = game.run(1, "--json");
  assert.equal(existsSync(marker), true);
  assert.ok(report.checks.some(check => check.stage === "install" && check.status === "FAIL"));
  assert.ok(report.checks.some(check => check.code === "QUALITY_SCENARIO_UNAVAILABLE"));
});

test("a build cannot replace a committed scenario with new content", buildOnly, t => {
  const game = fixture(t);
  game.config();
  game.write(scenario, "export {};");
  game.write("package.json", JSON.stringify({ scripts: { build: "echo fixture" } }));
  game.write("tools/npm", `#!/bin/sh\nmkdir -p dist\ncp index.html dist/index.html\necho 'throw 1;' > '${scenario}'\n`, { mode: 0o700 });
  game.commit();
  const report = game.run(2, "--json");
  assert.ok(report.checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
  assert.ok(report.checks.some(check => check.code === "QUALITY_SCENARIO_CHANGED"));
});
