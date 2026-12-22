import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkChessPreflight, checkWarnings, validInspection } from "../../scripts/check-chess-preflight.mjs";

const ORIGINAL = "51a8ac0939853bebbf6d0c84efa19262f2ab6245";
const UPDATED = "b758aec86afaf29b50b1e92542f013b29403c3f4";
const SCRIPT = fileURLToPath(new URL("../../scripts/check-chess-preflight.mjs", import.meta.url));
const PRIVATE = "synthetic-private-finding";
const SHELL = "src/services/live/randseedSdkRuntime.ts";

function warning(code, file, line) {
  return { kind: "warning", code, file, line, reason: PRIVATE, action: "Fixture advice" };
}

const shell = warning("SOURCE_SHELL_ESCAPE", SHELL, 107);
const review = warning("QUALITY_ROOM_REVIEW", "randseed.quality.json");
const observation = warning("SOURCE_ROOM_OBSERVATION_REVIEW", "src/services/live/randseedRoomAdapter.ts", 190);
const current = [
  warning("SOURCE_ROOM_CLOCK_REVIEW", "server/game/clockController.ts", 104),
  warning("SOURCE_ROOM_SETTLEMENT_REVIEW", "server/game/randseedGameServer.ts", 287),
  warning("SOURCE_ROOM_RECONNECT_REVIEW", "src/services/live/randseedRoomAdapter.ts", 194),
  shell,
  observation,
  review,
];

test("the revision matcher requires a useful warning at the expected location", () => {
  assert.equal(checkWarnings(UPDATED, current).status, 0);
  const wrong = checkWarnings(UPDATED, current.map(fix => fix === shell ? { ...shell, line: 106 } : fix));
  assert.equal(wrong.status, 1);
  assert.deepEqual(wrong.messages, [`Missing SOURCE_SHELL_ESCAPE at ${SHELL}:107`]);
  const noAdvice = checkWarnings(UPDATED, [...current.slice(0, -1), { ...review, action: " " }]);
  assert.deepEqual(noAdvice, { status: 1, messages: ["Missing QUALITY_ROOM_REVIEW at randseed.quality.json"] });
  const old = checkWarnings(ORIGINAL, current);
  assert.equal(old.status, 1);
  assert.ok(old.messages.includes("Missing SOURCE_ROOM_AWAIT_IO at server/game/randseedGameServer.ts:195"));
  assert.ok(old.messages.includes(`Missing SOURCE_ROOM_OBSERVATION_REVIEW at ${observation.file}:187`));
  assert.ok(!JSON.stringify(old).includes(PRIVATE));
});

test("resolved warning types cannot reappear in the updated snapshot", () => {
  const fix = warning("SOURCE_ROOM_WALL_CLOCK", PRIVATE, 42);
  const result = checkWarnings(UPDATED, [...current, fix]);
  assert.deepEqual(result, { status: 1, messages: ["Unexpected SOURCE_ROOM_WALL_CLOCK in the updated Chess snapshot."] });
});

test("checker accepts only the expected Room Observation uncertainty and an otherwise clean inspection", () => {
  const workflow = { stage: "workflow", code: "WORKFLOW_V19", status: "PASS" };
  const deployment = { stage: "config", code: "CONFIG_VALID", status: "PASS" };
  const config = { stage: "quality", group: "config", code: "QUALITY_NOT_CONFIGURED", status: "N/A" };
  const hold = { stage: "config", code: "ROOM_OBSERVATION_TARGET_UNVERIFIED", status: "UNVERIFIED" };
  const clean = [workflow, deployment, config];
  const inspection = { scope: "inspect", revision: null, checks: [...clean, hold], fixes: current };
  assert.equal(validInspection(inspection), true);
  assert.equal(validInspection({ ...inspection, scope: "build" }), false);
  assert.equal(validInspection({ ...inspection, revision: UPDATED }), false);
  assert.equal(validInspection({ ...inspection, checks: [workflow, deployment, { ...config, status: "PASS" }, hold] }), false);
  assert.equal(validInspection({ ...inspection, checks: clean }), false);
  assert.equal(validInspection({ ...inspection, checks: [...clean, { ...hold, stage: "quality" }] }), false);
  assert.equal(validInspection({ ...inspection, checks: [...clean, { ...hold, status: "PASS" }] }), false);
  assert.equal(validInspection({ ...inspection, checks: [...clean, hold, hold] }), false);
  assert.equal(validInspection({ ...inspection, checks: [...clean, hold, { ...hold, code: "UNRELATED" }] }), false);
  assert.equal(validInspection({ ...inspection, checks: [...clean, hold, { ...workflow, status: "FAIL" }] }), false);
  assert.equal(validInspection({ ...inspection, fixes: [...current, { ...observation, kind: "error" }] }), false);
  assert.equal(validInspection({ ...inspection, fixes: undefined }), false);
});

test("missing or unsupported checkouts fail closed without echoing paths", t => {
  const root = mkdtempSync(join(tmpdir(), "randseed-regression-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const missing = checkChessPreflight(join(root, PRIVATE));
  assert.equal(missing.status, 2);
  assert.ok(!JSON.stringify(missing).includes(PRIVATE));
  const result = spawnSync(process.execPath, [SCRIPT, root], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 2, result.error?.message ?? result.stderr);
  assert.doesNotMatch(result.stdout, new RegExp(PRIVATE));
  assert.equal(result.stderr, "");
});
