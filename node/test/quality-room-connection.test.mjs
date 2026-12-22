import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectSource } from "../bin/quality-source.mjs";

const CODE = "SOURCE_ROOM_OBSERVATION_REVIEW";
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
  assert.match(fixes[0].action, /If the target Play host requires.*ROOM_SDK_UPGRADE_REQUIRED.*observationProtocol: 2.*after ambiguous spreads and before connect\(\)/);
  assert.match(fixes[0].action, /Rebuild and redeploy.*Guard v2 and browser membership.*legacy-only host, omit the option/);
  assert.doesNotMatch(JSON.stringify(fixes), /private-value/);
});

test("numeric two, known unrelated spreads and aliases give usable source evidence", t => {
  const fixes = scan(t, {
    [FILE]: 'import { RoomClient as Client } from "@randseed/game-sdk";\n'
      + "new Client({ ...unknown, observationProtocol: 2 });\n"
      + "new Client({ observationProtocol: 2, ...(opts ? { matchOptions } : { onJoinDiagnosticError: log }) });\n"
      + "new Client({ observationProtocol: 2, ...{ matchOptions } });\n"
      + 'new Client({ "observationProtocol": 2 as const });\n'
      + "new Client({ observationProtocol: 2, ...(opts ? { observationProtocol } : {}) });\n",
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

test("gitless CLI inspection gives an advisory without changing the exit status", t => {
  const root = game(t, { [FILE]: `${SDK}\nnew RoomClient({});` });
  const result = spawnSync(process.execPath, [CLI, "preflight", "--read-only", "--json"], {
    cwd: root, encoding: "utf8", timeout: 15_000,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "inspect");
  assert.ok(report.fixes.some(fix => fix.code === CODE && fix.kind === "warning"));
  assert.ok(!report.checks.some(check => check.code === CODE));
});

const canBuild = process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node);
test("build mode reports the source advisory while packaging a committed game", { skip: !canBuild }, t => {
  const root = game(t, { [FILE]: `${SDK}\nnew RoomClient({});` });
  for (const args of [["init", "-q"], ["add", "."], ["commit", "-qm", "Fixture"]]) {
    const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  }
  const result = spawnSync(process.execPath, [CLI, "preflight", "--json"], { cwd: root, encoding: "utf8", timeout: 15_000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "build");
  assert.ok(report.fixes.some(fix => fix.code === CODE));
  assert.ok(report.checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
});
