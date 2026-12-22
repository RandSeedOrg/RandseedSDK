import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const SDK = "@randseed/game-sdk";
const PRIVATE = "synthetic-secret-marker";
const PASS = "export default ({assert}) => assert.equal(0, 0);";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-quality-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, contents) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  }
  function git(...args) {
    const child = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, encoding: "utf8" });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
    return child.stdout.trim();
  }
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  return {
    root, save,
    select(capabilities, scenarios) {
      save("randseed.quality.json", JSON.stringify({ version: 1, capabilities, scenarios }));
    },
    scenario(id, source = PASS) {
      save(`test/randseed/${id}.test.mjs`, source);
    },
    commit() {
      git("init", "--quiet");
      git("add", "-A");
      git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Quality fixture");
      return git("rev-parse", "HEAD");
    },
    run(status, ...flags) {
      const result = spawnSync(process.execPath, [CLI, "preflight", "--json", ...flags],
        { cwd: root, encoding: "utf8", timeout: 20_000 });
      assert.equal(result.status, status, result.error?.message ?? result.stdout);
      assert.equal(result.stderr, "");
      assert.doesNotMatch(result.stdout, new RegExp(PRIVATE));
      return JSON.parse(result.stdout);
    },
  };
}

function group(report, name) {
  return report.checks.find(item => item.stage === "quality" && item.group === name);
}

function sdkFixture(game, resolved) {
  game.save("package.json", JSON.stringify({
    dependencies: { [SDK]: "1.2.3" },
    scripts: { preinstall: "touch unexpected-install", build: "touch unexpected-build" },
  }));
  game.save("package-lock.json", JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { [SDK]: "1.2.3" } },
      [`node_modules/${SDK}`]: { version: resolved },
    },
  }, null, 2));
}

test("read-only reports source locations and SDK drift without enabling gameplay or installing", t => {
  const game = fixture(t);
  sdkFixture(game, PRIVATE);
  game.save("src/main.ts", "// source header\nconst frame = window.parent;\n");
  const report = game.run(0, "--read-only");
  assert.equal(group(report, "config").code, "QUALITY_NOT_CONFIGURED");
  assert.deepEqual(report.fixes.filter(fix => fix.kind === "warning").map(fix => [fix.code, fix.file, fix.line]), [
    ["SOURCE_SHELL_ESCAPE", "src/main.ts", 2],
    ["SDK_LOCK_PIN_MISMATCH", "package-lock.json", 9],
  ]);
  assert.ok(report.fixes.every(fix => fix.action));
  assert.equal(existsSync(join(game.root, "node_modules")), false);
  for (const name of ["unexpected-install", "unexpected-build"]) {
    assert.equal(existsSync(join(game.root, name)), false);
  }
});

test("read-only verifies requested SDK pins and reports unexecuted scenarios", t => {
  const game = fixture(t);
  game.select(["sdk"], ["version-build"]);
  game.scenario("version-build", `throw Error("${PRIVATE}");`);
  sdkFixture(game, "1.2.3");
  const report = game.run(2, "--read-only");
  assert.equal(group(report, "sdk").code, "SDK_PINS_MATCH");
  assert.equal(group(report, "version-build").code, "QUALITY_SCENARIO_NOT_RUN");
  sdkFixture(game, PRIVATE);
  assert.equal(group(game.run(1, "--read-only"), "sdk").code, "SDK_PIN_MISMATCH");
});

test("build keeps mixed outcomes, reads committed HEAD, and verifies a repaired revision", BUILD, t => {
  const game = fixture(t);
  game.select([], ["cold-start", "multi-room", "version-build"]);
  game.scenario("cold-start", `export default ({assert}) => assert.equal(1, 2, "${PRIVATE}");`);
  game.scenario("multi-room");
  const revision = game.commit();
  game.scenario("cold-start");
  game.scenario("version-build");

  const report = game.run(1);
  assert.equal(report.revision, revision);
  assert.equal(group(report, "cold-start").code, "QUALITY_SCENARIO_FAILED");
  assert.equal(group(report, "multi-room").assertions, 1);
  assert.equal(group(report, "multi-room").status, "PASS");
  assert.equal(group(report, "version-build").code, "QUALITY_SCENARIO_UNAVAILABLE");
  assert.ok(report.fixes.some(fix => fix.file === "test/randseed/cold-start.test.mjs" && fix.action));

  const repaired = game.commit();
  const rerun = game.run(0, "--build");
  assert.equal(rerun.revision, repaired);
  assert.ok(["cold-start", "multi-room", "version-build"].every(id => group(rerun, id).status === "PASS"));
});

test("build leaves absent capability coverage unverified even when a scenario passes", BUILD, t => {
  const game = fixture(t);
  game.select(["persistence", "guardV2", "purchases", "statistics"], ["version-build"]);
  game.scenario("version-build");
  game.commit();
  const report = game.run(2);
  assert.equal(group(report, "version-build").status, "PASS");
  for (const capability of ["persistence", "guardV2", "purchases", "statistics"]) {
    assert.equal(group(report, capability).code, "QUALITY_COVERAGE_MISSING");
    assert.equal(group(report, capability).status, "UNVERIFIED");
  }
  assert.ok(report.fixes.some(fix => fix.code === "QUALITY_COVERAGE_MISSING" &&
    fix.file === "randseed.quality.json" && fix.action.includes("cold-start or multi-room")));
});

test("a rejected build skips selected scenarios with a repair action", BUILD, t => {
  const game = fixture(t);
  game.select([], ["clock"]);
  game.scenario("clock", `export default () => { throw Error("${PRIVATE}"); };`);
  game.save("dist/bundle.js", "window.parent;");
  game.commit();
  const report = game.run(1);
  assert.ok(report.checks.some(check => check.code === "BROWSER_SHELL_ESCAPE"));
  assert.equal(group(report, "clock").code, "QUALITY_SCENARIO_NOT_RUN");
  assert.ok(report.fixes.some(fix => fix.code === "QUALITY_SCENARIO_NOT_RUN" &&
    fix.action.includes("build and package prerequisites")));
});
