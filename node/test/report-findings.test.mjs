import assert from "node:assert/strict";
import test from "node:test";
import { configFixes } from "../bin/deploy-fixes.mjs";
import { buildFindings } from "../bin/report-findings.mjs";
import { qualityCheck } from "../bin/quality-plan.mjs";

const scenarios = ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"];
const check = (code, details = {}) => ({ code, stage: "quality", status: "UNVERIFIED", ...details });
const fix = (code, file, line) => ({ code, kind: "warning", file, ...(line && { line }) });
const report = (scope, checks, fixes = []) => ({ scope, revision: null, checks, fixes });
const byCode = (entries, code) => entries.find(entry => entry.code === code);

test("Chess inspection keeps source warnings and all six scenario references", () => {
  const skipped = "QUALITY_SCENARIO_NOT_RUN";
  const input = report("inspect", [
    check("ROOM_OBSERVATION_TARGET_MATCH", { status: "PASS" }),
    check("QUALITY_ROOM_PACKAGE_UNAVAILABLE", { group: "room" }),
    ...scenarios.map(group => check(skipped, { group })),
  ], [
    fix("SOURCE_ROOM_CLOCK_REVIEW", "server/game/clockController.ts", 108),
    fix("SOURCE_ROOM_SETTLEMENT_REVIEW", "server/game/randseedGameServer.ts", 280),
    fix("MIXED_LOCKFILES", "package-lock.json"),
    fix("ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED", "randseed.fullstack.json"),
    ...scenarios.map(group => fix(skipped, `test/randseed/${group}.test.mjs`)),
  ]);
  const saved = structuredClone(input);
  const entries = buildFindings(input);
  assert.deepEqual(input, saved);
  assert.deepEqual(byCode(entries, skipped), {
    code: skipped, category: "READ_ONLY_SKIPPED", priority: "P1", blocking: true,
    checkIndexes: [2, 3, 4, 5, 6, 7], fixIndexes: [4, 5, 6, 7, 8, 9], groups: scenarios,
  });
  assert.deepEqual(entries.filter(item => item.category === "CODE_RISK").map(item => [item.line, item.priority, item.blocking]),
    [[108, "P1", false], [280, "P1", false]]);
  assert.equal(byCode(entries, "QUALITY_ROOM_PACKAGE_UNAVAILABLE").category, "READ_ONLY_SKIPPED");
  assert.equal(byCode(entries, "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED").blocking, false);
  assert.equal(byCode(entries, "MIXED_LOCKFILES").category, "CONFIG_WARNING");
  assert.equal(byCode(entries, "ROOM_PREVIEW_REQUIRED").blocking, false);
  assert.equal(byCode(entries, "ROOM_OBSERVATION_TARGET_MATCH"), undefined);
});

test("BLJ write and guard checks link only their source locations in either mode", () => {
  const write = "ROOM_WRITE_READ_UNVERIFIED";
  const guard = "ROOM_GUARDED_ACTION_UNVERIFIED";
  const wallet = "src/backend/platform/platformWalletLedger.ts";
  const client = "src/lib/randseed/roomSessionClient.ts";
  const writeReview = "SOURCE_ROOM_READ_BUDGET_REVIEW";
  const guardReview = "SOURCE_ROOM_GUARDED_ACTION_REVIEW";
  const checks = [check(write, { file: wallet, line: 169 }), check(guard, { file: client, line: 274 })];
  const advice = [fix(writeReview, wallet, 172), fix(guardReview, client, 274), fix(writeReview, wallet, 169),
    fix(guardReview, "src/other.ts", 274), fix("SOURCE_ROOM_RECONNECT_REVIEW", client, 274)];
  for (const scope of ["inspect", "build"]) {
    assert.deepEqual(configFixes(".", undefined, checks, advice), []);
    const entries = buildFindings(report(scope, checks, advice));
    assert.deepEqual(byCode(entries, write), {
      code: write, category: "CODE_RISK", priority: "P0", blocking: true,
      checkIndexes: [0], fixIndexes: [2], file: wallet, line: 169,
    });
    assert.deepEqual(byCode(entries, guard).fixIndexes, [1]);
    assert.deepEqual(byCode(entries, writeReview).fixIndexes, [0]);
    assert.deepEqual(byCode(entries, guardReview).fixIndexes, [3]);
    assert.equal(byCode(entries, "SOURCE_ROOM_RECONNECT_REVIEW").blocking, false);
  }
  const unknown = check("UNKNOWN_EVIDENCE");
  const fallbacks = configFixes(".", undefined, [...checks, unknown], advice);
  assert.deepEqual(fallbacks.map(item => item.code), ["REVIEW_CHECK"]);
  const entries = buildFindings(report("build", [...checks, unknown], [...advice, ...fallbacks]));
  assert.equal(byCode(entries, unknown.code).blocking, true);
  assert.equal(byCode(entries, "REVIEW_CHECK"), undefined);
  assert.equal(configFixes(".", undefined, checks, [advice[0]])[0].code, "REVIEW_CHECK");
});

test("missing evidence and build skips stay distinct from environment blockers", () => {
  const checks = [
    check("QUALITY_SCENARIO_NOT_RUN", { group: "clock" }),
    check("QUALITY_SCENARIO_UNAVAILABLE", { group: "slow-io" }),
    check("QUALITY_SCENARIO_NO_ASSERTIONS", { group: "assets" }),
    check("GIT_REVISION_UNAVAILABLE"),
    check("PREREQUISITE_UNAVAILABLE"),
    check("WORKFLOW_V18_LEGACY"),
    check("QUALITY_SCENARIO_FAILED", { status: "FAIL", group: "multi-room" }),
  ];
  const entries = buildFindings(report("build", checks));
  assert.deepEqual(entries[0], {
    code: "QUALITY_SCENARIO_FAILED", category: "CODE_RISK", priority: "P0",
    blocking: true, checkIndexes: [6], fixIndexes: [], group: "multi-room",
  });
  assert.equal(byCode(entries, "GIT_REVISION_UNAVAILABLE").category, "ENVIRONMENT_BLOCKED");
  assert.equal(entries.filter(entry => entry.category === "VALIDATION_REQUIRED").length, 5);
  const inspected = buildFindings(report("inspect", checks.slice(0, 3)));
  assert.deepEqual(byCode(inspected, "QUALITY_SCENARIO_NOT_RUN").groups, ["clock"]);
  assert.equal(byCode(inspected, "QUALITY_SCENARIO_UNAVAILABLE").category, "VALIDATION_REQUIRED");
  assert.equal(byCode(entries, "ROOM_PREVIEW_REQUIRED"), undefined);
  assert.deepEqual(buildFindings(report("build", [check("CONFIG_VALID", { status: "PASS" })])), []);
});

test("shared codes keep distinct coverage groups, config files, and fields", () => {
  const coverage = "QUALITY_COVERAGE_MISSING";
  const failed = "SDK_PIN_MISMATCH";
  const input = report("build", [check(failed, { status: "FAIL", group: "sdk" })], [
    { ...fix("SDK_LOCK_PIN_MISMATCH", "package-lock.json"), field: "a" },
    { ...fix("SDK_LOCK_PIN_MISMATCH", "package-lock.json"), field: "b" },
    fix("SDK_LOCK_PIN_MISMATCH", "Cargo.lock"),
  ]);
  qualityCheck(input, "guardV2", "UNVERIFIED", coverage, "Missing", "Verify");
  qualityCheck(input, "persistence", "UNVERIFIED", coverage, "Missing", "Verify");
  const result = buildFindings(input);
  assert.deepEqual(result.map(item => [item.checkIndexes, item.fixIndexes, item.group]), [
    [[0], [0], "sdk"], [[0], [1], "sdk"], [[0], [2], "sdk"],
    [[1], [3], "guardV2"], [[2], [4], "persistence"],
  ]);
});
