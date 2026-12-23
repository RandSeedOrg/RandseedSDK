import assert from "node:assert/strict";
import { statSync } from "node:fs";
import test from "node:test";
import { guidanceFor } from "../bin/report-guidance.mjs";
import { scenarioReview } from "../bin/quality-guidance.mjs";

const empty = { checks: [], fixes: [] };

function forCode(code, category = "CODE_RISK", fields = {}, report = empty) {
  return guidanceFor({ code, category, fixIndexes: [], ...fields }, report);
}

test("clock and settlement guidance names the Chess recovery cases and expected outcomes", () => {
  const clock = forCode("SOURCE_ROOM_CLOCK_REVIEW");
  assert.deepEqual(clock.verification.scenarios, ["clock"]);
  assert.match(clock.verification.acceptanceCriteria.join(" "), /missing and recovered.*exactly once.*empty tick/);
  assert.match(clock.repairSteps.join(" "), /elapsed time separate from persisted epoch time/);

  const settlement = forCode("SOURCE_ROOM_SETTLEMENT_REVIEW");
  assert.deepEqual(settlement.verification.scenarios, ["cold-start", "slow-io"]);
  assert.match(settlement.verification.acceptanceCriteria.join(" "), /final settlement write.*without another tick.*once.*same match ID/);
  assert.match(settlement.repairSteps.join(" "), /actual code.*synthetic inputs.*counted assertions/);
  assert.equal(settlement.verification.command, "randseed preflight --json");
});

test("write/read guidance covers pending and recovered outcomes and links the wallet helper", () => {
  const required = forCode("ROOM_WRITE_READ_UNVERIFIED");
  assert.deepEqual(required, forCode("SOURCE_ROOM_READ_BUDGET_REVIEW"));
  assert.deepEqual(required.verification.scenarios, ["cold-start"]);
  const criteria = required.verification.acceptanceCriteria.join(" ");
  assert.match(criteria, /pending write past the wait limit.*no effects.*Unrelated actions continue/);
  assert.match(criteria, /acknowledgment.*stale revision.*until a fresh authoritative read/);
  assert.match(criteria, /does not replay.*new explicit intent applies once/);
  assert.match(required.verification.tools[0], /verifyWalletRecovery .*protocol\/quality\/wallet-recovery\.mjs/);
  assert.ok(statSync(new URL("../../protocol/quality/wallet-recovery.mjs", import.meta.url)).isFile());
});

test("reconnect guidance links the actual Room helper and covers the ordering and terminal cases", () => {
  const { verification } = forCode("SOURCE_ROOM_RECONNECT_REVIEW");
  assert.deepEqual(verification.scenarios, ["multi-room"]);
  assert.match(verification.tools[0], /verifyRoomConnectionLifecycle .*protocol\/quality\/room-connection\.mjs/);
  assert.ok(statSync(new URL("../../protocol/quality/room-connection.mjs", import.meta.url)).isFile());
  assert.match(verification.acceptanceCriteria.join(" "), /either order.*Late events.*terminal snapshot.*input stays locked/s);
});

test("skip guidance preserves all known scenario names and asks for one committed run", () => {
  const groups = ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"];
  const result = forCode("QUALITY_SCENARIO_NOT_RUN", "READ_ONLY_SKIPPED", { groups: [...groups, "clock", "extra"] });
  assert.deepEqual(result.verification.scenarios, groups);
  assert.equal(result.repairSteps.length, 1);
  assert.match(result.repairSteps[0], /trusted game checkout on committed HEAD/);
  assert.match(result.verification.acceptanceCriteria[0], /passes its counted assertions/);

  for (const code of ["QUALITY_ROOM_PACKAGE_UNAVAILABLE", "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED"]) {
    const skipped = forCode(code, "READ_ONLY_SKIPPED");
    assert.deepEqual(skipped.verification.scenarios, []);
    assert.equal(skipped.verification.command, "randseed preflight --json");
  }
});

test("environment blockers keep the precise linked runtime action and fixed verification command", () => {
  const action = "Use trusted Node.js 24 on Linux. Keep the declared backend runtime.";
  const report = {
    fixes: [
      { code: "QUALITY_ROOM_RUNTIME_UNSUPPORTED", action },
      { code: "REVIEW_CHECK", action: "Review the workflow." },
      { code: "OTHER", action: "Unrelated advice." },
    ],
  };
  const runtime = forCode("QUALITY_ROOM_RUNTIME_UNSUPPORTED", "ENVIRONMENT_BLOCKED", { fixIndexes: [0, 1] }, report);
  assert.deepEqual(runtime.repairSteps, [action]);
  assert.equal(runtime.verification.command, "randseed preflight --json");
  assert.match(forCode("GIT_REVISION_UNAVAILABLE", "ENVIRONMENT_BLOCKED").repairSteps[0], /committed HEAD/);
});

test("failed selected scenarios reuse existing scenario guidance", () => {
  const result = forCode("QUALITY_SCENARIO_FAILED", "VALIDATION_REQUIRED", { group: "multi-room" });
  assert.deepEqual(result.verification.scenarios, ["multi-room"]);
  assert.deepEqual(result.verification.acceptanceCriteria, [scenarioReview("multi-room")]);
});

test("unrecognized checks and Preview avoid implying local execution or verification", () => {
  const fallback = forCode("UNKNOWN", "VALIDATION_REQUIRED", { group: "clock" });
  assert.deepEqual(fallback.verification.scenarios, []);
  assert.equal(fallback.verification.command, undefined);
  assert.match(fallback.repairSteps[0], /reported finding/);

  const preview = forCode("ROOM_PREVIEW_REQUIRED", "PREVIEW_REQUIRED");
  assert.match(preview.repairSteps[0], /authorized Sandbox or multi-account Preview/);
  assert.deepEqual(preview.verification.scenarios, []);
  assert.equal(preview.verification.command, undefined);
});

test("mixed lockfile advice verifies usage and avoids choosing a package manager for the game", () => {
  const result = forCode("MIXED_LOCKFILES", "CONFIG_WARNING");
  assert.match(result.repairSteps.join(" "), /Confirm which lockfile.*Remove only lockfiles verified to be unused/);
  assert.match(result.verification.acceptanceCriteria[0], /clean dependency installation/);
  assert.deepEqual(result.verification.scenarios, []);
});
