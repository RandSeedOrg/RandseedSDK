import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { configFixes } from "../bin/deploy-fixes.mjs";
import { inspectSource } from "../bin/quality-source.mjs";

const CODE = "SOURCE_ROOM_OBSERVATION_REVIEW";
const REQUIRED = "ROOM_OBSERVATION_TARGET_UNVERIFIED";
const MISMATCH = "ROOM_OBSERVATION_TARGET_MISMATCH";
const MATCH = "ROOM_OBSERVATION_TARGET_MATCH";
const PLAY_UNKNOWN = "SOURCE_PLAY_BASE_URL_UNVERIFIED";
const FILE = "src/room.ts";
const SDK = 'import { RoomClient } from "@randseed/game-sdk";';
const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));

function game(t, sources) {
  const root = mkdtempSync(join(tmpdir(), "randseed-observation-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = { ".github/workflows/randseed-deploy.yml": "# randseed-workflow-version: 19\n",
    "dist/index.html": "<html><head></head></html>", ...sources };
  for (const [file, source] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return root;
}

function scan(t, files) {
  const report = { fixes: [] };
  inspectSource(game(t, files), null, report);
  return report.fixes.filter(fix => fix.code === CODE);
}

test("reports each omitted, wrong and unknown RoomClient option without leaking literals", t => {
  const fixes = scan(t, { [FILE]: `${SDK}
new RoomClient({ onSnapshot() {}, matchOptions: { observationProtocol: 2 } });
new RoomClient({ "observationProtocol": "private-value" });
new RoomClient(config);
new RoomClient({ observationProtocol: 1 });
new RoomClient({ observationProtocol: 2, ...overrides });
new RoomClient({ ...overrides });` });
  assert.deepEqual(fixes.map(fix => [fix.kind, fix.file, fix.line]),
    [2, 3, 4, 5, 6, 7].map(line => ["warning", FILE, line]));
  assert.match(fixes[0].reason, /no observationProtocol option/);
  assert.match(fixes[1].reason, /literal.*other than numeric 2/);
  assert.match(fixes[2].reason, /could not be verified/);
  assert.match(fixes[3].reason, /literal.*other than numeric 2/);
  assert.match(fixes[4].reason, /could not be verified/);
  assert.match(fixes[5].reason, /could not be verified/);
  assert.equal(fixes[1].current, "Unsupported literal");
  assert.equal(fixes[0].field, "observationProtocol");
  assert.match(fixes[0].required, /Numeric 2.*verified/);
  assert.match(fixes[0].suggested, /observationProtocol: 2 if the target requires it/);
  assert.match(fixes[0].action, /If the target Play host requires.*ROOM_SDK_UPGRADE_REQUIRED.*observationProtocol: 2.*after ambiguous spreads and before connect\(\)/);
  assert.match(fixes[0].action, /Commit the changes.*rerun.*redeploying.*Guard v2 and browser membership.*legacy-only host, omit the option/);
  assert.match(fixes[0].action, /Declare the verified Play target.*targetObservationProtocol: 1 or 2.*Never select legacy just to pass/);
  assert.doesNotMatch(JSON.stringify(fixes), /private-value/);
});

test("numeric two, known unrelated spreads and aliases give usable source evidence", t => {
  const fixes = scan(t, {
    [FILE]: 'import { RoomClient as Client } from "@randseed/game-sdk";\n'
      + "new Client({ ...unknown, observationProtocol: 2 });\n"
      + "new Client({ observationProtocol: 2, ...(opts ? { matchOptions } : { onJoinDiagnosticError: log }) });\n"
      + "new Client({ observationProtocol: 2, ...{ matchOptions } });\n"
      + 'new Client({ "observationProtocol": 2 as const });\n'
      + "new Client({ observationProtocol: 2, ...(opts ? { observationProtocol } : {}) });\n"
      + "new Client({ observationProtocol: 2, },);\n",
    "src/space.ts": 'import * as SDK from "@randseed/game-sdk";\nnew SDK.RoomClient({ observationProtocol: 2 });',
  });
  assert.deepEqual(fixes.map(fix => [fix.file, fix.line]), [[FILE, 6]]);
});

test("ignores non-SDK, shadowed, unconstructed, commented and mock clients", t => {
  assert.deepEqual(scan(t, {
    [FILE]: `${SDK}\nfunction fake(RoomClient) { new RoomClient({}); }`,
    "src/other.ts": 'import { RoomClient } from "./elsewhere.js";\nnew RoomClient({});',
    "src/comment.ts": `${SDK}\n// new RoomClient({ observationProtocol: 1 });`,
    "src/mock/room.ts": `${SDK}\nnew RoomClient({});`,
    "test/room.ts": `${SDK}\nnew RoomClient({});`,
  }), []);
});

test("gitless CLI inspection requires Observation evidence even without a quality plan", t => {
  const root = game(t, { [FILE]: `${SDK}\nnew RoomClient({});` });
  const run = (...flags) => spawnSync(process.execPath, [CLI, "preflight", "--read-only", ...flags], {
    cwd: root, encoding: "utf8", timeout: 15_000,
  });
  const result = run("--json");
  assert.equal(result.status, 2, result.error?.message ?? result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "inspect");
  assert.ok(report.fixes.some(fix => fix.code === CODE && fix.kind === "warning"));
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
  assert.deepEqual(report.checks.filter(check => check.code === REQUIRED).map(({ stage, status }) => [stage, status]),
    [["config", "UNVERIFIED"]]);
  const terminal = run();
  assert.equal(terminal.status, 2);
  assert.match(terminal.stdout, /SOURCE_ROOM_OBSERVATION_REVIEW/);
  assert.doesNotMatch(terminal.stdout, /REVIEW_CHECK|\.github\/workflows\/randseed-deploy\.yml/);
});

const canBuild = process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node);
function commitGame(root) {
  for (const args of [["add", "."], ["commit", "-qm", "Fixture"]]) {
    const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  }
}

test("build records incomplete Observation evidence and accepts repaired committed source", { skip: !canBuild }, t => {
  const root = game(t, { [FILE]: `${SDK}\nnew RoomClient({});` });
  const git = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  assert.equal(git.status, 0, git.error?.message ?? git.stderr);
  commitGame(root);
  const run = (...flags) => spawnSync(process.execPath, [CLI, "preflight", ...flags], {
    cwd: root, encoding: "utf8", timeout: 15_000,
  });
  const result = run("--json");
  assert.equal(result.status, 2, result.error?.message ?? result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "build");
  assert.ok(report.fixes.some(fix => fix.code === CODE));
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
  assert.ok(report.checks.some(check => check.code === REQUIRED && check.status === "UNVERIFIED"));
  assert.ok(report.checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
  const output = run();
  assert.equal(output.status, 2);
  assert.match(output.stdout, /Current value Omitted.*\n.*Required value Numeric 2.*\n.*Suggested value observationProtocol: 2/);
  assert.doesNotMatch(output.stdout, /REVIEW_CHECK|\.github\/workflows\/randseed-deploy\.yml/);

  writeFileSync(join(root, FILE), `${SDK}\nnew RoomClient({ observationProtocol: 2, },);`);
  commitGame(root);
  for (const flags of [["--json"], ["--json", "--read-only"]]) {
    const repaired = run(...flags);
    assert.equal(repaired.status, 0, repaired.error?.message ?? repaired.stdout);
    const evidence = JSON.parse(repaired.stdout);
    assert.ok(!evidence.fixes.some(fix => fix.code === CODE));
    assert.ok(!evidence.checks.some(check => check.code === REQUIRED));
  }
});

test("required Observation checks count all recognized gaps beyond the fix display cap", t => {
  const constructors = Array.from({ length: 52 }, () => "new RoomClient({});").join("\n");
  const root = game(t, { [FILE]: `${SDK}\n${constructors}` });
  const report = { fixes: [], checks: [] };
  inspectSource(root, null, report);
  assert.equal(report.fixes.filter(fix => fix.code === CODE).length, 40);
  assert.equal(report.checks.filter(check => check.code === REQUIRED).length, 1);
  assert.match(report.checks[0].message, /52 RoomClient constructors/);
});

test("Observation guidance preserves fallback advice for unrelated checks", () => {
  const fixes = configFixes(".", null, [
    { status: "UNVERIFIED", code: REQUIRED },
    { status: "FAIL", code: MISMATCH },
    { status: "UNVERIFIED", code: "ARTIFACT_CHECK_UNAVAILABLE" },
  ]);
  assert.deepEqual(fixes.map(fix => [fix.code, fix.file]),
    [["REVIEW_CHECK", ".github/workflows/randseed-deploy.yml"]]);
});

function inspectTarget(t, target, source) {
  const root = game(t, { [FILE]: `${SDK}\n${source}` });
  const report = { fixes: [], checks: [] };
  inspectSource(root, null, report, target);
  return report;
}

test("reports a local match only when every recognized constructor matches the declared target", t => {
  for (const [target, source, unknownLines] of [
    [1, "new RoomClient();\nnew RoomClient({ ...{ matchOptions } });", []],
    [2, "new RoomClient({ ...opaque, observationProtocol: 2 });\nnew RoomClient({ observationProtocol: 2, ...(opts ? { diagnostics } : {}) });", [2, 3]],
  ]) {
    const { checks, fixes } = inspectTarget(t, target, source);
    const [observation, ...bases] = checks;
    assert.deepEqual([observation.stage, observation.status, observation.code], ["config", "PASS", MATCH]);
    assert.deepEqual(bases.map(({ code, status, file, line, field }) => [code, status, file, line, field]),
      unknownLines.map(line => [PLAY_UNKNOWN, "UNVERIFIED", FILE, line, "baseUrl"]));
    assert.match(observation.message, /Verify the target host and served bundle separately/);
    assert.ok(!fixes.some(fix => fix.code === CODE));
    assert.ok(fixes.some(fix => fix.code === "SOURCE_ROOM_PROFILE_REVIEW"));
  }
});

test("retains the source location of a declared-target mismatch beyond the warning cap", t => {
  const source = Array.from({ length: 50 }, () => "new RoomClient(unknown);").join("\n");
  const { checks, fixes } = inspectTarget(t, 2, `${source}\nnew RoomClient({});`);
  assert.deepEqual(checks.map(({ stage, status, code }) => [stage, status, code]), [["config", "FAIL", MISMATCH]]);
  assert.equal(fixes.length, 40);
  assert.ok(fixes.some(fix => fix.code === CODE && fix.kind === "error" && fix.file === FILE && fix.line === 52
    && fix.suggested === "observationProtocol: 2"));
});

test("does not accept numeric 1 as legacy omission and does not infer the host", t => {
  const { checks, fixes } = inspectTarget(t, 1, "new RoomClient({ observationProtocol: 1 });");
  assert.equal(checks[0].code, MISMATCH);
  assert.equal(fixes[0].kind, "error");
  assert.match(fixes[0].suggested, /Remove observationProtocol/);
  assert.match(fixes[0].action, /Confirm the target Play host uses the legacy/);
});

test("leaves indirect, opaque or incomplete source evidence unverified for a declared target", t => {
  for (const [target, source, playUnknown] of [
    [1, "export const client = createClient();", false],
    [2, "new RoomClient({ observationProtocol: 2, ...opaque });", true],
    [1, "new RoomClient({ __proto__: options });", true],
    [1, String.raw`new RoomClient({ observationProtoco\u006c: 2 });`, false],
    [2, "new RoomClient({ observationProtocol: option });", false],
  ]) {
    const { checks, fixes } = inspectTarget(t, target, source);
    const [observation, ...bases] = checks;
    assert.deepEqual([observation.stage, observation.status, observation.code], ["config", "UNVERIFIED", REQUIRED]);
    assert.deepEqual(bases.map(({ code, status, file, line, field }) => [code, status, file, line, field]),
      playUnknown ? [[PLAY_UNKNOWN, "UNVERIFIED", FILE, 2, "baseUrl"]] : []);
    assert.equal(fixes[0].code, CODE);
    assert.equal(fixes[0].file, source.includes("new RoomClient") ? FILE : "randseed.quality.json");
  }
});
