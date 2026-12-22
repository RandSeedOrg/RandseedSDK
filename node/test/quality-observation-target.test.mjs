import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const PREFIX = "ROOM_OBSERVATION_TARGET_";
const FIX = "SOURCE_ROOM_OBSERVATION_REVIEW";
const ROOM = "src/room.ts";
const FIXTURE = 'import { RoomClient as OfficialRoom } from "@randseed/game-sdk";\n';

function project(t, { protocol, source, scenario = false }) {
  const root = mkdtempSync(join(tmpdir(), "randseed-observation-target-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(file, content) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: root, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<!doctype html><html><head><title>Fixture</title></head><body></body></html>");
  if (source) save(ROOM, FIXTURE + source);
  if (protocol !== undefined) {
    const plan = scenario ? { capabilities: [], scenarios: ["multi-room"] } : {};
    save("randseed.quality.json", JSON.stringify({ version: 1, targetObservationProtocol: protocol, ...plan }));
  }
  if (scenario) save("test/randseed/multi-room.test.mjs", "export default ({ assert }) => assert.equal(2, 1 + 1);\n");
  git("add", "-A");
  git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Observation fixture");
  return root;
}

function preflight(root, expectedExit, readOnly, json = true) {
  const flags = [...(readOnly ? ["--read-only"] : []), ...(json ? ["--json"] : [])];
  const result = spawnSync(process.execPath, [CLI, "preflight", ...flags], {
    cwd: root, encoding: "utf8", timeout: 35_000,
  });
  assert.equal(result.status, expectedExit, result.error?.message ?? result.stdout);
  assert.equal(result.stderr, "");
  return json ? JSON.parse(result.stdout) : result.stdout;
}

function checkVerdict(report, expected) {
  const checks = report.checks.filter(check => check.code.startsWith(PREFIX));
  assert.equal(checks.length, expected ? 1 : 0);
  if (!expected) return;
  const statuses = { MATCH: "PASS", MISMATCH: "FAIL", UNVERIFIED: "UNVERIFIED" };
  assert.equal(checks[0].code, PREFIX + expected);
  assert.equal(checks[0].status, statuses[expected]);
  assert.equal(checks[0].stage, "config");
}

const omitted = "new OfficialRoom({});";
const literal = "new OfficialRoom({ observationProtocol: 2 });";

test("explicit Room Observation targets affect both CLI scopes without changing undeclared games", BUILD, t => {
  const cases = [
    { source: "", exit: 0 },
    { source: omitted, exit: 2, verdict: "UNVERIFIED" },
    { source: literal, exit: 0 },
    { protocol: 2, source: literal, exit: 0, verdict: "MATCH" },
    { protocol: 2, source: omitted, exit: 1, verdict: "MISMATCH" },
    { protocol: 2, source: 'new OfficialRoom({ observationProtocol: "2" });', exit: 1, verdict: "MISMATCH" },
    { protocol: 2, source: "new OfficialRoom({ observationProtocol: 2, ...opaque });", exit: 2, verdict: "UNVERIFIED" },
    { protocol: 2, source: "export const room = undefined;", exit: 2, verdict: "UNVERIFIED", location: "randseed.quality.json" },
    { protocol: 1, source: omitted, exit: 0, verdict: "MATCH" },
    { protocol: 1, source: "new OfficialRoom({ observationProtocol: 1 });", exit: 1, verdict: "MISMATCH" },
    { protocol: 1, source: literal, exit: 1, verdict: "MISMATCH" },
  ];
  for (const entry of cases) {
    const root = project(t, entry);
    for (const readOnly of [true, false]) {
      const report = preflight(root, entry.exit, readOnly);
      assert.equal(report.scope, readOnly ? "inspect" : "build");
      checkVerdict(report, entry.verdict);
      assert.ok(report.checks.some(check => check.code === "QUALITY_NOT_CONFIGURED" && check.status === "N/A"));
      assert.ok(!report.checks.some(check => check.code.startsWith("QUALITY_SCENARIO_")));
      if (entry.location) {
        const fix = report.fixes.find(item => item.code === FIX);
        assert.equal(fix?.file, entry.location);
        assert.equal(fix?.line, undefined);
      }
    }
  }
});

test("a proven conflict remains actionable when preceded by unresolved constructors", BUILD, t => {
  const source = `${omitted}\n${"new OfficialRoom(opaque);\n".repeat(42)}${literal}`;
  const root = project(t, { protocol: 1, source });
  const report = preflight(root, 1, true);
  checkVerdict(report, "MISMATCH");
  const conflict = report.fixes.find(fix => fix.code === FIX && fix.file === ROOM && fix.line === 45);
  assert.equal(conflict?.field, "observationProtocol");
  assert.ok(conflict.required && conflict.action);
  const output = preflight(root, 1, false, false);
  assert.match(output, /FAIL config \(ROOM_OBSERVATION_TARGET_MISMATCH\)/);
  assert.match(output, /src\/room\.ts:45 observationProtocol/);
  assert.doesNotMatch(output, /REVIEW_CHECK|\.github\/workflows\/randseed-deploy\.yml/);
});

test("a compatible local option does not replace an existing quality scenario", BUILD, t => {
  const root = project(t, { protocol: 2, source: literal, scenario: true });
  const inspection = preflight(root, 2, true);
  checkVerdict(inspection, "MATCH");
  assert.equal(inspection.checks.find(check => check.group === "multi-room")?.code, "QUALITY_SCENARIO_NOT_RUN");
  const built = preflight(root, 0, false);
  checkVerdict(built, "MATCH");
  const scenario = built.checks.find(check => check.group === "multi-room");
  assert.equal(scenario?.code, "QUALITY_SCENARIO_PASSED");
  assert.equal(scenario?.assertions, 1);
});
