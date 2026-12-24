import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const SOURCE = "src/hosted.ts";
const SHELL_FAIL = "SOURCE_SHELL_ORIGIN_OVERRIDE";
const SHELL_UNKNOWN = "SOURCE_SHELL_ORIGIN_UNVERIFIED";
const BASE_FAIL = "SOURCE_PLAY_BASE_URL_MISMATCH";
const BASE_UNKNOWN = "SOURCE_PLAY_BASE_URL_UNVERIFIED";
const CODES = [SHELL_FAIL, SHELL_UNKNOWN, BASE_FAIL, BASE_UNKNOWN];

function fixture(t, source) {
  const root = mkdtempSync(join(tmpdir(), "randseed-hosted-preflight-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    ".github/workflows/randseed-deploy.yml": "# randseed-workflow-version: 19\n",
    "dist/index.html": "<!doctype html><html><head><title>Fixture</title></head><body></body></html>",
    [SOURCE]: source,
    "test/example.ts": 'import { RuntimeClient } from "@randseed/game-sdk";\nnew RuntimeClient({ hostOrigin: "https://ignored.example.invalid" });',
  };
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Hosted Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
      cwd: root, encoding: "utf8", timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "-m", "Synthetic hosted fixture");
  return { root, revision: git("rev-parse", "HEAD") };
}

function preflight(game, status, { readOnly = false, json = true } = {}) {
  const flags = [...(readOnly ? ["--read-only"] : []), ...(json ? ["--json"] : [])];
  const result = spawnSync(process.execPath, [CLI, "preflight", ...flags], {
    cwd: game.root, encoding: "utf8", timeout: 35_000,
  });
  assert.ifError(result.error);
  assert.equal(result.stderr, "");
  assert.equal(result.status, status, result.stdout);
  assert.doesNotMatch(result.stdout, /synthetic-private-path|must-stay-private/);
  if (!json) return result.stdout;
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, readOnly ? "inspect" : "build");
  assert.equal(report.revision, readOnly ? null : game.revision);
  return report;
}

function sourceChecks(report, expected) {
  const checks = report.checks.filter(check => CODES.includes(check.code));
  assert.deepEqual(checks.map(check => [check.code, check.status, check.file, check.line, check.field])
    .sort((left, right) => left[3] - right[3]), expected);
  const findings = report.findings.filter(finding => CODES.includes(finding.code));
  const fixes = report.fixes.filter(fix => CODES.includes(fix.code));
  assert.equal(findings.length, checks.length);
  assert.equal(fixes.length, checks.length);
  for (const check of checks) {
    const index = report.checks.indexOf(check);
    const linked = findings.filter(finding => finding.checkIndexes.includes(index));
    assert.equal(linked.length, 1);
    const [finding] = linked;
    assert.deepEqual([finding.code, finding.file, finding.line], [check.code, check.file, check.line]);
    assert.equal(finding.category, "CODE_RISK");
    assert.equal(finding.blocking, true);
    assert.equal(finding.fixIndexes.length, 1);
    const fix = report.fixes[finding.fixIndexes[0]];
    assert.deepEqual([fix.code, fix.file, fix.line, fix.field], [check.code, check.file, check.line, check.field]);
    assert.ok(fix.action, `${fix.code} should contain repair guidance`);
  }
}

function managedSource() {
  return [
    'import { RuntimeClient, AgentGameBridge, RoomClient, fetchPlayerMatchHistory } from "@randseed/game-sdk";',
    'new RuntimeClient({ readinessMode: "game" });',
    'new AgentGameBridge("fixture", undefined, adapter);',
    "new RoomClient({ observationProtocol: 2 });",
    'fetchPlayerMatchHistory({ gameId: "fixture", baseUrl: "./" });',
    '// new RuntimeClient({ hostOrigin: "https://ignore.example.invalid" });',
    'const example = \'new RuntimeClient({ hostOrigin: "https://ignore.example.invalid" });\';',
    'function local(RuntimeClient) { new RuntimeClient({ hostOrigin: "https://ignore.example.invalid" }); }',
  ].join("\n");
}

test("managed Runtime and Agent plus same-game Play defaults pass both preflight scopes", BUILD, (t) => {
  const game = fixture(t, managedSource());
  for (const readOnly of [true, false]) sourceChecks(preflight(game, 0, { readOnly }), []);
});

test("preflight links each hosted override to its own source location and redacts origin material", BUILD, (t) => {
  const game = fixture(t, [
    'import { RuntimeClient, AgentGameBridge as Agent } from "@randseed/game-sdk";',
    'new RuntimeClient({ hostOrigin: "https://test.randseed.org" });',
    'new Agent("fixture", "https://must-stay-private.example.invalid", adapter);',
    'new RuntimeClient({ hostOrigin: window.__randseedRuntimeV1.origin });',
    'const appOrigin = window.__randseedRuntimeV1.origin;',
  ].join("\n"));
  const expected = [
    [SHELL_FAIL, "FAIL", SOURCE, 2, "hostOrigin"],
    [SHELL_FAIL, "FAIL", SOURCE, 3, "hostOrigin"],
    [SHELL_FAIL, "FAIL", SOURCE, 4, "hostOrigin"],
    [SHELL_FAIL, "FAIL", SOURCE, 5, "hostOrigin"],
  ];
  for (const readOnly of [true, false]) sourceChecks(preflight(game, 1, { readOnly }), expected);
  const output = preflight(game, 1, { json: false });
  assert.match(output, /SOURCE_SHELL_ORIGIN_OVERRIDE/);
  assert.match(output, /src\/hosted\.ts:2 hostOrigin/);
  assert.match(output, /src\/hosted\.ts:3 hostOrigin/);
});

test("unresolved hosted options remain blocking when trusted full preflight otherwise passes", BUILD, (t) => {
  const game = fixture(t, [
    'import { RuntimeClient, fetchMatchReplay } from "@randseed/game-sdk";',
    "new RuntimeClient({ ...runtimeOptions });",
    'fetchMatchReplay({ gameId: "fixture", matchId: "fixture-match", baseUrl: getConfiguredPlayBase() });',
  ].join("\n"));
  const expected = [
    [SHELL_UNKNOWN, "UNVERIFIED", SOURCE, 2, "hostOrigin"],
    [BASE_UNKNOWN, "UNVERIFIED", SOURCE, 3, "baseUrl"],
  ];
  for (const readOnly of [true, false]) sourceChecks(preflight(game, 2, { readOnly }), expected);
});

test("Room and Archive cannot be configured against the Shell origin", BUILD, (t) => {
  const game = fixture(t, [
    'import { RoomClient, fetchPlayerMatchHistory } from "@randseed/game-sdk";',
    'new RoomClient({ observationProtocol: 2, baseUrl: "https://test.randseed.org/synthetic-private-path" });',
    'fetchPlayerMatchHistory({ gameId: "fixture", baseUrl: "https://randseed.org/synthetic-private-path" });',
  ].join("\n"));
  const expected = [
    [BASE_FAIL, "FAIL", SOURCE, 2, "baseUrl"],
    [BASE_FAIL, "FAIL", SOURCE, 3, "baseUrl"],
  ];
  for (const readOnly of [true, false]) sourceChecks(preflight(game, 1, { readOnly }), expected);
});
