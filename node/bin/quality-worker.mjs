import strict from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { createAuthoritativeClockEvidence } from "./quality-authoritative-clock.mjs";
import { createGameplayEvidence } from "./quality-gameplay.mjs";
import { createGuardV2Evidence } from "./quality-guard-v2.mjs";

const assertions = [strict.ok, strict.equal, strict.deepEqual];
const names = ["ok", "equal", "deepEqual"];
const RESULT_FD = 3;
const sampleAdapter = Symbol.for("randseed.quality.sample-adapter");

function countedAssertions(state) {
  return Object.freeze(Object.fromEntries(assertions.map((assert, index) => [
    names[index],
    (...args) => {
      try {
        assert(...args);
        state.count += 1;
      } catch (error) {
        state.failed = true;
        throw error;
      }
    },
  ])));
}

async function loadScenario(path) {
  try {
    const module = await import(pathToFileURL(path).href);
    return typeof module.default === "function" ? module.default : undefined;
  } catch {
    return undefined;
  }
}

async function exercise(scenario, capabilities, { gameplay, guardV2, authoritativeClock }) {
  const state = { count: 0, failed: false, skipped: false };
  await test("RandSeed quality scenario", async () => {
    try {
      await scenario({
        assert: countedAssertions(state),
        capabilities: Object.freeze(capabilities),
        ...(gameplay ? { gameplay: gameplay.api } : {}),
        ...(guardV2 ? { guardV2: guardV2.api } : {}),
        ...(authoritativeClock ? { authoritativeClock: authoritativeClock.api } : {}),
        skip: () => { state.skipped = true; },
      });
    } catch {
      state.failed = true;
    } finally {
      state.clock = authoritativeClock?.result();
    }
  });
  return [scenarioOutcome(state), state.count, state.clock];
}

function scenarioOutcome(state) {
  if (state.failed) return "failed";
  if (state.skipped) return "skip";
  if (!state.count) return "empty";
  return globalThis[sampleAdapter] === true ? "sample" : "pass";
}

const [, , path, capabilities, hasGameplay, hasGuard, hasClock] = process.argv;
globalThis[sampleAdapter] = false;
const gameplay = hasGameplay === "gameplay" ? createGameplayEvidence(JSON.parse(readFileSync(0, "utf8"))) : null;
const guardV2 = hasGuard === "guardV2" ? createGuardV2Evidence() : null;
const authoritativeClock = hasClock === "authoritativeClock" ? createAuthoritativeClockEvidence() : null;
const scenario = await loadScenario(path);
const [outcome, count, clock] = scenario
  ? await exercise(scenario, JSON.parse(capabilities), { gameplay, guardV2, authoritativeClock })
  : ["unloadable", 0, authoritativeClock?.result()];
const evidence = gameplay?.result();
const result = evidence === "passed" && outcome !== "pass" ? "missing" : evidence;
const guard = guardV2?.result();
const guardResult = guard?.status === "passed" ? `passed:${guard.action}` : guard?.status;
const fields = [outcome, count, result, guardResult && `guard=${guardResult}`, clock && `clock=${clock}`];
writeSync(RESULT_FD, fields.filter(value => value !== undefined).join(":") + "\n");
