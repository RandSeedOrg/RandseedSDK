import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateGameManifest } from "../dist/index.js";

const fixture = JSON.parse(readFileSync(new URL("../../protocol/gameplay-cases.json", import.meta.url), "utf8"));
const manifest = {
  title: "Gameplay modes fixture", version: "1.0.0",
  minPlayers: 1, maxPlayers: 3, tickRateHz: 20, persistentTable: false,
};

test("shared gameplay profiles extend the existing manifest contract", () => {
  assert.deepEqual(fixture.profiles.map(({ config }) => config.gameplayMode), ["state-based", "real-time", "hybrid"]);
  for (const profile of fixture.profiles) {
    const { config, manifest: guarded } = profile;
    const checked = { ...manifest, ...guarded };
    validateGameManifest(checked);
    assert.equal(Object.hasOwn(checked, "gameplayMode"), false);
    const expected = config.gameplayMode === "hybrid" ? config.actions["state-based"] : config.actions;
    assert.deepEqual(guarded.guardedHumanActions, expected);
    assert.equal(guarded.guardedHumanActionsVersion, expected === undefined ? undefined : 2);
  }
  validateGameManifest(manifest);
});

test("shared input examples preserve the game fields and explicitly represent guards", () => {
  const modes = new Set(fixture.profiles.map(({ config }) => config.gameplayMode));
  assert.ok(fixture.invalidConfigs.length > 0);
  assert.ok(fixture.rejectedActions.every(item => modes.has(item.gameplayMode)));
  for (const profile of fixture.profiles) {
    for (const { name, fields, guard, data } of profile.examples) {
      const requirement = profile.manifest.guardedHumanActions?.includes(name) ?? false;
      assert.equal(typeof guard === "string", requirement, name);
      assert.deepEqual(data, { ...fields, action: name, ...(requirement ? { actionGuard: guard } : {}) });
    }
  }
});
