import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const CODE = "QUALITY_ROOM_REVIEW";
const CONFIG = "randseed.quality.json";
const PRIVATE = "synthetic-quality-private-value";
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-quality-guidance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, contents) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  }
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  return {
    save,
    backend() {
      save("randseed.fullstack.json", JSON.stringify({ backend: { runtime: "nodejs-24", entrypoint: "server.mjs" } }));
      save("server.mjs", `throw Error("${PRIVATE}")`);
    },
    commit() {
      git("init", "--quiet");
      git("add", "-A");
      git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Quality Fixture");
    },
    run(status, flags, json = true) {
      const result = spawnSync(process.execPath, [CLI, "preflight", ...flags, ...(json ? ["--json"] : [])],
        { cwd: root, encoding: "utf8", timeout: 20_000 });
      assert.equal(result.status, status, result.error?.message ?? result.stdout);
      assert.equal(result.stderr, "");
      assert.ok(!result.stdout.includes(PRIVATE));
      return json ? JSON.parse(result.stdout) : result.stdout;
    },
  };
}

function findFix(report, code, file) {
  const fix = report.fixes.find(item => item.code === code && item.file === file);
  assert.ok(fix, `${code} at ${file}`);
  return fix;
}

test("backend review gives selected behavior recommendations in text and JSON without changing the inspection exit code", t => {
  const game = fixture(t);
  game.backend();
  const report = game.run(0, ["--read-only"]);
  assert.ok(report.checks.some(check => check.code === "QUALITY_NOT_CONFIGURED" && check.status === "N/A"));
  const review = findFix(report, CODE, CONFIG);
  assert.equal(review.kind, "warning");
  assert.equal(report.fixes.filter(fix => fix.code === CODE).length, 1);
  assert.match(review.action, /final settlement.*without another tick/);
  assert.match(review.action, /both readiness and snapshot orders and terminal snapshots/);
  assert.match(review.action, /missing or recovered samples and stale views/);
  assert.match(review.action, /merging sparse archive records/);
  const output = game.run(0, ["--read-only"], false);
  assert.match(output, /WARNING randseed\.quality\.json \(QUALITY_ROOM_REVIEW\)/);
  assert.match(output, /commit them and run randseed preflight again/);
});

test("Room review is absent for a static game or an invalid or configured quality plan", t => {
  const game = fixture(t);
  assert.ok(!game.run(0, ["--read-only"]).fixes.some(fix => fix.code === CODE));
  game.backend();
  game.save(CONFIG, "{");
  assert.ok(!game.run(1, ["--read-only"]).fixes.some(fix => fix.code === CODE));
  game.save(CONFIG, JSON.stringify({ version: 1, capabilities: [], scenarios: ["multi-room"] }));
  const report = game.run(2, ["--read-only"]);
  assert.ok(!report.fixes.some(fix => fix.code === CODE));
  assert.equal(findFix(report, "QUALITY_SCENARIO_UNAVAILABLE", "test/randseed/multi-room.test.mjs").kind, "warning");
});

test("a committed backend without a plan receives guidance during the default packaging check", BUILD, t => {
  const game = fixture(t);
  game.backend();
  game.save("dist/index.html", '<html><head><script type="module" src="/room.js"></script></head></html>');
  game.save("dist/room.js", 'export const roomHeaders = revision => ({ "X-RandSeed-Room-Membership-V1": String(revision) });');
  game.commit();
  const report = game.run(0, []);
  assert.ok(report.checks.some(check => check.code === "ROOM_MEMBERSHIP_TRANSPORT_READY"));
  assert.ok(report.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY"));
  assert.equal(findFix(report, CODE, CONFIG).kind, "warning");
});

test("a failed selected scenario offers repair guidance and keeps private test output out of the report", BUILD, t => {
  const game = fixture(t);
  const file = "test/randseed/multi-room.test.mjs";
  game.save(CONFIG, JSON.stringify({ version: 1, capabilities: [], scenarios: ["multi-room"] }));
  game.save(file, `export default ({assert}) => assert.equal(false, true, "${PRIVATE}");`);
  game.commit();
  const report = game.run(1, []);
  const fix = findFix(report, "QUALITY_SCENARIO_FAILED", file);
  assert.match(fix.action, /both orders.*terminal snapshot/);
  assert.match(fix.action, /commit them and run randseed preflight again/);
  assert.equal(fix.kind, "error");
});
