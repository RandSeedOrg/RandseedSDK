import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createGameplayEvidence, gameplayManifestMatches, inspectGameplay, reportGameplay } from "../bin/quality-gameplay.mjs";

const cases = JSON.parse(readFileSync(new URL("../../protocol/gameplay-cases.json", import.meta.url)));
const CONFIG = "randseed.gameplay.json";
const baseManifest = { title: "Fixture", version: "1.0.0", minPlayers: 1, maxPlayers: 2, tickRateHz: 1, persistentTable: true };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-gameplay-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: join(root, CONFIG) };
}

function report() {
  return { checks: [], fixes: [] };
}

test("gameplay profile is optional and valid shared profiles are read as data", t => {
  const { root, file } = fixture(t);
  const result = report();
  assert.equal(inspectGameplay(root, result), null);
  for (const { config } of cases.profiles) {
    writeFileSync(file, JSON.stringify(config));
    assert.deepEqual(inspectGameplay(root, result), config);
  }
  assert.deepEqual(result, report());
});

test("unsafe and invalid profiles fail without echoing file contents", t => {
  const { root, file } = fixture(t);
  for (const source of ["!private-log-marker", " ".repeat(16 * 1024 + 1), Buffer.from([255]),
    ...cases.invalidConfigs.map(config => JSON.stringify(config))]) {
    writeFileSync(file, source);
    const result = report();
    assert.equal(inspectGameplay(root, result), null);
    assert.equal(result.checks[0].status, "FAIL");
    assert.equal(result.checks[0].code, "GAMEPLAY_CONFIG_INVALID");
    assert.equal(result.fixes[0].file, CONFIG);
    assert.doesNotMatch(JSON.stringify(result), /private-log-marker/);
  }
  rmSync(file);
  symlinkSync("missing-gameplay-profile.json", file);
  const result = report();
  assert.equal(inspectGameplay(root, result), null);
  assert.equal(result.checks[0].code, "GAMEPLAY_CONFIG_INVALID");
});

test("complete local evidence covers the exact manifest and every action", () => {
  for (const { config, manifest, examples } of cases.profiles) {
    const evidence = createGameplayEvidence(config);
    assert.equal(evidence.result(), "missing");
    assert.ok(evidence.api.checkManifest({ ...baseManifest, ...manifest }));
    for (const [index, { name, data, guard }] of examples.entries()) {
      assert.equal(evidence.result(), "missing", `Before action ${index}`);
      assert.ok(evidence.api.checkAction(name, data, guard));
    }
    assert.equal(evidence.result(), "passed");
  }
});

test("incorrect field presence or order and invalid action samples latch a failure", () => {
  const [state, realtime] = cases.profiles;
  const a = createGameplayEvidence(state.config);
  assert.equal(a.api.checkManifest({ ...baseManifest, ...state.manifest, guardedHumanActions: ["join_seat", "move"] }), false);
  assert.equal(a.api.checkManifest({ ...baseManifest, ...state.manifest }), true);
  assert.equal(a.result(), "manifest");
  assert.equal(gameplayManifestMatches(state.config, state.manifest), false);
  assert.equal(gameplayManifestMatches(realtime.config, {}), false);
  assert.equal(gameplayManifestMatches(realtime.config, { ...baseManifest, guardedHumanActions: undefined }), false);
  for (const sample of cases.rejectedActions) {
    const profile = cases.profiles.find(({ config }) => config.gameplayMode === sample.gameplayMode);
    const evidence = createGameplayEvidence(profile.config);
    assert.equal(evidence.api.checkAction(sample.name, sample.data, sample.expectedGuard), false);
    assert.equal(evidence.result(), "action");
  }
});

test("evidence diagnostics use stable, actionable codes", () => {
  const result = report();
  for (const outcome of ["missing", "manifest", "action", "passed"]) reportGameplay(result, outcome);
  assert.deepEqual(result.checks.map(check => check.status), ["UNVERIFIED", "FAIL", "FAIL", "PASS"]);
  assert.equal(result.fixes.length, 3);
});
