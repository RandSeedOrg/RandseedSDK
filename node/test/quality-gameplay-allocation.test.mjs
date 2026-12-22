import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectPlan } from "../bin/deploy-plan.mjs";
import { inspectGameplay } from "../bin/quality-gameplay.mjs";
import { gameplayManifest } from "../dist/gameplay-mode.js";

const { profiles } = JSON.parse(readFileSync(new URL("../../protocol/gameplay-cases.json", import.meta.url)));
const fullstack = { backend: { runtime: "nodejs-22", entrypoint: "server.mjs" } };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-gameplay-allocation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>Local allocation fixture</title>");
  return {
    deployment(room) {
      writeFileSync(join(root, "randseed.fullstack.json"), JSON.stringify({ ...fullstack, room }));
      const checks = [];
      return { plan: inspectPlan(root, checks), checks };
    },
    gameplay(profile) {
      writeFileSync(join(root, "randseed.gameplay.json"), JSON.stringify(profile));
      const report = { checks: [], fixes: [] };
      return { config: inspectGameplay(root, report), report };
    },
  };
}

for (const { config, manifest } of profiles) {
  for (const allocationPolicy of ["open", "matchmaking"]) {
    test(allocationPolicy + " preserves " + config.gameplayMode + " and its existing guard fields", t => {
      const { deployment, gameplay } = fixture(t);
      const parsed = gameplay(config);
      assert.deepEqual(parsed.report, { checks: [], fixes: [] });
      assert.deepEqual(parsed.config, config);
      const { plan, checks } = deployment({ allocationPolicy });
      assert.equal(plan.backend.allocationPolicy, allocationPolicy);
      assert.equal(checks[0].code, "CONFIG_VALID");
      assert.deepEqual(gameplayManifest(parsed.config), manifest);
      assert.equal(Object.hasOwn(manifest, "guardedHumanActionsVersion"), config.gameplayMode !== "real-time");
    });
  }
}

test("workflow v19 defaults to Open Room with or without an explicit room object", t => {
  const { deployment, gameplay } = fixture(t);
  for (const { config, manifest } of profiles) {
    const parsed = gameplay(config);
    for (const room of [undefined, {}]) {
      const { plan, checks } = deployment(room);
      assert.equal(plan.backend.allocationPolicy, "open");
      assert.equal(checks[0].status, "PASS");
      assert.deepEqual(gameplayManifest(parsed.config), manifest);
    }
  }
});

test("rejects allocation, gameplay and observation fields in the other configuration", t => {
  const { deployment, gameplay } = fixture(t);
  for (const extra of [{ gameplayMode: "state-based" }, { observationProtocol: 2 }, { guardedHumanActionsVersion: 2 }]) {
    const { plan, checks } = deployment({ allocationPolicy: "open", ...extra });
    assert.equal(plan, null);
    assert.equal(checks[0].code, "ROOM_POLICY_INVALID");
  }
  for (const extra of [{ allocationPolicy: "matchmaking" }, { observationProtocol: 2 }]) {
    const { config, report } = gameplay({ ...profiles[0].config, ...extra });
    assert.equal(config, null);
    assert.equal(report.checks[0].code, "GAMEPLAY_CONFIG_INVALID");
  }
});
