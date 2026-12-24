import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const SERVER = "@randseed/server-sdk";
const CODE = "SERVER_SDK_NPM_DEPRECATED";
const GIT = "git+https://github.com/RandSeedOrg/RandseedSDK.git";
const SHA = "1".repeat(40);
const PUBLIC_TARBALL = "https://registry.npmjs.org/@randseed/server-sdk/-/server-sdk-0.2.0-beta.0.tgz";
const OFFLINE_BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };

function run(cwd, command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function fixture(t, dependencies = { [SERVER]: "0.2.0-beta.0" }) {
  const root = mkdtempSync(join(tmpdir(), "randseed-legacy-server-sdk-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(file, value, mode) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value, null, 2), { mode });
  }
  function git(...args) {
    const result = run(root, "git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<!doctype html><html><head></head><body>Fixture</body></html>");
  save("package.json", { name: "fixture", dependencies, scripts: { build: "exit 99" } });
  const installLog = join(root, "npm-call.log");
  save("sentinels/npm", '#!/bin/sh\nprintf "%s\\n" "$@" > "$LEGACY_NPM_CALL"\n', 0o755);
  const env = { ...process.env, PATH: join(root, "sentinels") + ":" + process.env.PATH, LEGACY_NPM_CALL: installLog };
  delete env.sdk_dir;
  delete env.sdk_sha;
  return { root, save, git, env, installLog, preflight(exit, ...args) {
    const result = run(root, process.execPath, [CLI, "preflight", ...args], env);
    assert.equal(result.status, exit, result.stderr + result.stdout);
    assert.equal(result.stderr, "");
    return args.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
  } };
}

function verdict(report, file, field) {
  const checks = report.checks.filter(item => item.code === CODE);
  assert.equal(checks.length, 1);
  assert.deepEqual([checks[0].status, checks[0].file, checks[0].field], ["FAIL", file, field]);
  const findings = report.findings.filter(item => item.code === CODE);
  assert.equal(findings.length, 1);
  const item = findings[0];
  assert.deepEqual([item.priority, item.blocking, item.file, item.field], ["P0", true, file, field]);
  assert.deepEqual(item.checkIndexes, [report.checks.indexOf(checks[0])]);
  assert.equal(item.fixIndexes.length, 1);
  const fix = report.fixes[item.fixIndexes[0]];
  assert.deepEqual([fix.kind, fix.code, fix.file, fix.line, fix.field], ["error", CODE, file, checks[0].line, field]);
  assert.ok(fix.line > 0);
  assert.match(fix.action, /RandseedSDK\/blob\/main\/node\/README\.md#install-from-github/);
  assert.match(fix.action, /npm install --save-exact.*RandseedSDK\.git#/);
  assert.match(item.verification.acceptanceCriteria.join(" "), /lock resolves the reviewed full commit/);
  assert.ok(!report.fixes.some(row => ["REVIEW_CHECK", "SDK_PIN_REQUIRED", "SDK_LOCK_PIN_MISMATCH"].includes(row.code)));
  return fix;
}

test("the actual CLI blocks the old registry package with or without a quality plan", t => {
  const game = fixture(t);
  const field = `dependencies.${SERVER}`;
  for (const [capability, scenario] of [[null, null], ["sdk", "version-build"], ["statistics", "assets"]]) {
    if (capability) {
      game.save("randseed.quality.json", { version: 1, capabilities: [capability], scenarios: [scenario] });
      game.save(`test/randseed/${scenario}.test.mjs`, 'throw new Error("Must stay offline");');
    }
    const report = game.preflight(1, "--read-only", "--json");
    verdict(report, "package.json", field);
    assert.ok(!report.checks.some(item => /^SDK_PIN/.test(item.code)));
  }
  const text = game.preflight(1, "--read-only");
  assert.match(text, /CONFIG_WARNING P0 \(blocking\) SERVER_SDK_NPM_DEPRECATED/);
  assert.match(text, /FIX package\.json:\d+ dependencies\.@randseed\/server-sdk/);
  assert.match(text, /git\+https:\/\/github\.com\/RandSeedOrg\/RandseedSDK\.git#/);
  assert.doesNotMatch(text, /0\.2\.0-beta\.0|REVIEW_CHECK/);
});

test("a committed legacy dependency is stopped before any install or build", OFFLINE_BUILD, t => {
  const game = fixture(t);
  game.git("init", "--quiet");
  game.git("add", "--all");
  game.git("commit", "-qm", "Trusted offline fixture");
  const report = game.preflight(1, "--json");
  verdict(report, "package.json", `dependencies.${SERVER}`);
  assert.deepEqual(report.checks.filter(item => item.code === "PREREQUISITE_UNAVAILABLE").map(item => item.stage),
    ["install", "frontend", "backend", "package"]);
  assert.equal(existsSync(game.installLog), false);
});

test("a Git pin is accepted and a stale selected public npm archive is reported from the lock", t => {
  const dependencies = { [SERVER]: `${GIT}#${SHA}` };
  const game = fixture(t, dependencies);
  const key = `node_modules/${SERVER}`;
  const lock = { lockfileVersion: 3, packages: { "": { dependencies }, [key]: {
    resolved: `git+ssh://git@github.com/RandSeedOrg/RandseedSDK.git#${SHA}`,
  } } };
  game.save("package-lock.json", lock);
  assert.ok(!game.preflight(0, "--read-only", "--json").checks.some(item => item.code === CODE));
  lock.packages[key].resolved = PUBLIC_TARBALL + "?hidden-secret";
  game.save("package-lock.json", lock);
  const report = game.preflight(1, "--read-only", "--json");
  verdict(report, "package-lock.json", `packages["${key}"].resolved`);
  assert.doesNotMatch(JSON.stringify(report), /hidden-secret/);
});

test("the suggested install command requires a matching reviewed SHA", t => {
  const game = fixture(t);
  const fix = verdict(game.preflight(1, "--read-only", "--json"), "package.json", `dependencies.${SERVER}`);
  const command = fix.action.split("\n").find(line => line.startsWith('test -n "${sdk_dir'));
  assert.ok(command, "Expected a guarded install command");
  game.git("init", "--quiet");
  game.git("add", "--all");
  game.git("commit", "-qm", "Trusted review fixture");
  const reviewed = game.git("rev-parse", "HEAD");
  for (const env of [
    game.env, { ...game.env, sdk_dir: game.root }, { ...game.env, sdk_dir: game.root, sdk_sha: SHA },
  ]) {
    assert.equal(run(game.root, "sh", ["-c", command], env).status, 1);
    assert.equal(existsSync(game.installLog), false);
  }
  assert.equal(run(game.root, "sh", ["-c", command], { ...game.env, sdk_dir: game.root, sdk_sha: reviewed }).status, 0);
  assert.match(readFileSync(game.installLog, "utf8"), new RegExp(`RandseedSDK\\.git#${reviewed}\\n`));
});

test("other invalid configuration cannot suppress the independent legacy check", t => {
  const game = fixture(t, { [SERVER]: "latest", "@randseed/game-sdk": "^0.19.0" });
  game.save("randseed.fullstack.json", "{");
  game.save("randseed.quality.json", { version: 1, capabilities: ["sdk"], scenarios: ["version-build"] });
  game.save("test/randseed/version-build.test.mjs", 'throw new Error("Must stay offline");');
  const report = game.preflight(1, "--read-only", "--json");
  assert.equal(report.checks.filter(item => item.code === CODE && item.status === "FAIL").length, 1);
  assert.equal(report.checks.filter(item => item.code === "SDK_PIN_MISMATCH" && item.status === "FAIL").length, 1);
  const browser = report.findings.find(item => item.code === "SDK_PIN_MISMATCH");
  assert.deepEqual(browser.fixIndexes.map(index => report.fixes[index].field), ["dependencies.@randseed/game-sdk"]);
});

test("CLI help states the direct registry gate and links the migration guide", t => {
  const game = fixture(t);
  const help = game.preflight(0, "--help");
  assert.match(help, /retired @randseed\/server-sdk registry\s+distribution before dependency installation, even without a quality plan/);
  assert.match(help, /RandseedSDK\/blob\/main\/node\/README\.md#install-from-github/);
});
