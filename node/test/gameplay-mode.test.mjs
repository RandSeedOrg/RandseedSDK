import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gameplayManifest, matchesGameplayAction, validateGameManifest } from "../dist/index.js";

const fixtures = JSON.parse(readFileSync(new URL("../../protocol/gameplay-cases.json", import.meta.url), "utf8"));
const configs = new Map(fixtures.profiles.map(({ config }) => [config.gameplayMode, config]));
const invalidManifest = { code: "INVALID_MANIFEST" };

test("project a shared profile to existing guarded manifest fields and match shared actions", () => {
  for (const { config, manifest, examples } of fixtures.profiles) {
    assert.deepEqual(gameplayManifest(config), manifest);
    validateGameManifest({
      title: "Gameplay tryout", version: "1.0.0", minPlayers: 1, maxPlayers: 3,
      tickRateHz: 20, persistentTable: false, ...gameplayManifest(config),
    });
    for (const { name, data, guard } of examples) {
      assert.ok(matchesGameplayAction(config, name, data, guard), name);
    }
  }
});

test("reject malformed config and mismatched action envelopes from shared cases", () => {
  for (const config of fixtures.invalidConfigs) {
    assert.throws(() => gameplayManifest(config), invalidManifest);
    assert.throws(() => matchesGameplayAction(config, "move", {}), invalidManifest);
  }
  for (const { gameplayMode, name, data, expectedGuard } of fixtures.rejectedActions) {
    assert.equal(matchesGameplayAction(configs.get(gameplayMode), name, data, expectedGuard), false);
  }
});

test("use only authoritative valid guards and own action fields", () => {
  const state = configs.get("state-based");
  const guard = "a".repeat(128);
  const payload = Object.freeze({ action: "move", type: "unrelated", actionGuard: guard });
  assert.ok(matchesGameplayAction(state, "move", payload, guard));
  assert.equal(matchesGameplayAction(state, "move", payload), false);
  assert.equal(matchesGameplayAction(state, "move", Object.create(payload), guard), false);
  const inheritedGuard = Object.assign(Object.create({ actionGuard: guard }), { action: "move" });
  assert.equal(matchesGameplayAction(state, "move", inheritedGuard, guard), false);
  for (const invalid of ["", "a".repeat(129), "guard\n", "släsh", "a/b", null]) {
    assert.equal(matchesGameplayAction(state, "move", { action: "move", actionGuard: invalid }, invalid), false);
  }
  assert.equal(matchesGameplayAction(state, "move", [], guard), false);
});

test("real-time inputs carry no guard and only unrestricted real-time accepts new action names", () => {
  const strict = configs.get("real-time");
  const hybrid = configs.get("hybrid");
  const maximumName = "a".repeat(64);
  assert.ok(matchesGameplayAction(strict, maximumName, { action: maximumName }));
  assert.equal(matchesGameplayAction(hybrid, maximumName, { action: maximumName }), false);
  assert.equal(matchesGameplayAction(strict, "steer", { action: "steer", actionGuard: null }), false);
  assert.equal(matchesGameplayAction(strict, "steer", { action: "steer", actionGuard: undefined }), false);
  assert.equal(matchesGameplayAction(strict, "steer\n", { action: "steer\n" }), false);
});

test("action lists preserve order and are copied while enforcing bounds", () => {
  const actions = Array.from({ length: 64 }, (_, index) => "action_" + index).reverse();
  const config = { gameplayMode: "state-based", actions };
  const projected = gameplayManifest(config);
  assert.deepEqual(projected.guardedHumanActions, actions);
  projected.guardedHumanActions.pop();
  assert.equal(config.actions.length, 64);
  for (const invalid of [[...actions, "extra"], ["a".repeat(65)], Array(1)]) {
    assert.throws(() => gameplayManifest({ gameplayMode: "state-based", actions: invalid }), invalidManifest);
  }
});
