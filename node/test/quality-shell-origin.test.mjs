import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const OVERRIDE = "SOURCE_SHELL_ORIGIN_OVERRIDE";
const UNKNOWN = "SOURCE_SHELL_ORIGIN_UNVERIFIED";
const STANDARD = 'import { RuntimeClient } from "@randseed/game-sdk";\n';
const SOURCE = "src/main.ts";

function prepare(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-shell-origin-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries({
    ".github/workflows/randseed-deploy.yml": "# randseed-workflow-version: 19\n",
    "dist/index.html": "<!doctype html><html><head><title>Fixture</title></head><body></body></html>",
    [SOURCE]: "",
  })) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return root;
}

function preflight(root, source, exit) {
  writeFileSync(join(root, SOURCE), source);
  const result = spawnSync(process.execPath, [CLI, "preflight", "--read-only", "--json"], {
    cwd: root, encoding: "utf8", timeout: 20_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, exit, result.stdout);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function check(report, code, expected, line = 2, field = "hostOrigin") {
  const match = report.checks.filter(item => item.code === code);
  assert.equal(match.length, 1);
  assert.deepEqual([match[0].status, match[0].file, match[0].line, match[0].field], [expected, SOURCE, line, field]);
  const fix = report.fixes.find(item => item.code === code);
  assert.ok(fix.action);
  assert.deepEqual([fix.file, fix.line, fix.field], [SOURCE, line, field]);
  const risk = report.findings.find(item => item.code === code);
  assert.equal(risk.category, "CODE_RISK");
  assert.equal(risk.blocking, true);
  assert.equal(risk.checkIndexes.length, 1);
  assert.equal(risk.fixIndexes.length, 1);
}

test("hosted RuntimeClient enforces direct Shell overrides through real preflight", t => {
  const root = prepare(t);
  const forbidden = 'new RuntimeClient({ hostOrigin /* deprecated */: "https://must-stay-private.example.invalid" });';
  const failed = preflight(root, STANDARD + forbidden, 1);
  check(failed, OVERRIDE, "FAIL");
  assert.doesNotMatch(JSON.stringify(failed), /must-stay-private/);
  const ambiguous = preflight(root, STANDARD + "new RuntimeClient({ ...options });", 2);
  check(ambiguous, UNKNOWN, "UNVERIFIED");
  const valid = [
    'new RuntimeClient({ readinessMode: "game", xhostOriginx: "unrelated" });',
    "new RuntimeClient({ hostOrigin: undefined });",
    "new RuntimeClient();",
  ].join("\n");
  const clean = preflight(root, STANDARD + valid, 0);
  assert.ok(!clean.checks.some(item => [OVERRIDE, UNKNOWN].includes(item.code)));
});

test("official aliases and local options preserve attribution alongside shadows", t => {
  const root = prepare(t);
  const source = [
    'import { RuntimeClient as SDKRuntime } from "@randseed/game-sdk";',
    'import * as sdk from "@randseed/game-sdk";',
    'const origin = import.meta.env.VITE_HOST_ORIGIN;',
    'const RUNTIME_OPTIONS = { ["hostOrigin"]: origin };',
    'function local(SDKRuntime: any) { new SDKRuntime({ hostOrigin: origin }); }',
    'const unrelated = { hostOrigin: origin };',
    'new SDKRuntime(RUNTIME_OPTIONS);',
    'new sdk.AgentGameBridge(gameId, origin, adapter);',
    'new sdk.AgentGameBridge(gameId, undefined, adapter);',
    'new SDKRuntime({ ...{ hostOrigin: undefined }, readinessMode: "game" });',
  ].join("\n");
  const report = preflight(root, source, 1);
  const sites = report.checks.filter(item => item.code === OVERRIDE);
  assert.deepEqual(sites.map(({ line, field }) => [line, field]).sort(), [[4, "hostOrigin"], [8, "hostOrigin"]]);
  const bridge = report.fixes.find(item => item.line === 8);
  assert.match(bridge.action, /new AgentGameBridge\(gameId, undefined, adapter\)/);
  assert.doesNotMatch(bridge.action, /RuntimeClient/);
  assert.ok(!report.checks.some(item => item.code === UNKNOWN));
});

test("direct private origin reads work without a constructor and deduplicate inline reads", t => {
  const root = prepare(t);
  const privateMeta = `document.querySelector('meta[name="randseed-host-origin"]')?.content`;
  const bad = STANDARD + [
    `const rawOrigin = ${privateMeta};`,
    `new RuntimeClient({\n hostOrigin: ${privateMeta},\n});`,
    'const transport = window["__randseedRuntimeV1"];',
    'const safe = other.querySelector(\'meta[name="randseed-host-origin"]\');',
    'function shadow(document: any) { return document.querySelector(\'meta[name="randseed-host-origin"]\'); }',
    '// window.__randseedRuntimeV1;',
  ].join("\n");
  const report = preflight(root, bad, 1);
  const sites = report.checks.filter(item => item.code === OVERRIDE);
  assert.deepEqual(sites.map(({ line }) => line).sort(), [2, 4, 6]);
  assert.ok(!report.checks.some(item => item.code === UNKNOWN));
});

test("unknown spread presence stays unverified and an explicit override is a failure", t => {
  const root = prepare(t);
  for (const source of [
    "new RuntimeClient(getOptions());",
    "new RuntimeClient({ hostOrigin: undefined, ...options });",
    "new RuntimeClient({ [unknownKey]: value });",
    "new RuntimeClient({ hostOrigin, ...options });",
  ]) check(preflight(root, STANDARD + source, 2), UNKNOWN, "UNVERIFIED");
  check(preflight(root, STANDARD + "new RuntimeClient({ ...options, hostOrigin });", 1), OVERRIDE, "FAIL");
  const clean = preflight(root, STANDARD + [
    'const SDK_OPTIONS = { readinessMode: "game" };',
    'new RuntimeClient({ hostOrigin: "https://shell.example.invalid", ...options, hostOrigin: undefined });',
    'new RuntimeClient({ hostOrigin: void 0 });',
    'new RuntimeClient(SDK_OPTIONS);',
    'class Other { constructor(options) {} }',
    'new Other({ hostOrigin: location.origin });',
  ].join("\n"), 0);
  assert.ok(!clean.checks.some(item => [OVERRIDE, UNKNOWN].includes(item.code)));
});

test("a confirmed Shell override keeps its source fix when other diagnostics fill the budget", t => {
  const root = prepare(t);
  const rooms = 'import { RoomClient } from "@randseed/game-sdk";\n' + "new RoomClient({});\n".repeat(43);
  const report = preflight(root, STANDARD + rooms + "new RuntimeClient({ hostOrigin });", 1);
  check(report, OVERRIDE, "FAIL", 46);
  assert.equal(report.fixes.filter(fix => fix.code.startsWith("SOURCE_")).length, 40);
  assert.ok(report.checks.some(item => item.code === "ROOM_OBSERVATION_TARGET_UNVERIFIED"));
  writeFileSync(join(root, "randseed.quality.json"), '{"version":1,"targetObservationProtocol":2}');
  const conflicts = preflight(root, STANDARD + rooms + "new RuntimeClient({ hostOrigin });", 1);
  check(conflicts, OVERRIDE, "FAIL", 46);
  assert.equal(conflicts.fixes.filter(fix => fix.code.startsWith("SOURCE_")).length, 40);
  assert.ok(conflicts.fixes.some(fix => fix.code === "SOURCE_ROOM_OBSERVATION_REVIEW" && fix.kind === "error" && fix.line === 3));
});
