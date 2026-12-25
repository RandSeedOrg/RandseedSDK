import strict from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import test from "node:test";
import { pathToFileURL } from "node:url";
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

async function exercise(scenario, capabilities, gameplay, guardV2) {
  const state = { count: 0, failed: false, skipped: false };
  await test("RandSeed quality scenario", async () => {
    try {
      await scenario({
        assert: countedAssertions(state),
        capabilities: Object.freeze(capabilities),
        ...(gameplay ? { gameplay: gameplay.api } : {}),
        ...(guardV2 ? { guardV2: guardV2.api } : {}),
        skip: () => { state.skipped = true; },
      });
    } catch {
      state.failed = true;
    }
  });
  if (state.failed) return ["failed", state.count];
  if (state.skipped) return ["skip", state.count];
  if (!state.count) return ["empty", 0];
  return [globalThis[sampleAdapter] === true ? "sample" : "pass", state.count];
}

const [, , path, capabilities, hasGameplay, hasGuard] = process.argv;
globalThis[sampleAdapter] = false;
const gameplay = hasGameplay === "gameplay" ? createGameplayEvidence(JSON.parse(readFileSync(0, "utf8"))) : null;
const guardV2 = hasGuard === "guardV2" ? createGuardV2Evidence() : null;
const scenario = await loadScenario(path);
const [outcome, count] = scenario ? await exercise(scenario, JSON.parse(capabilities), gameplay, guardV2) : ["unloadable", 0];
const evidence = gameplay?.result();
const result = evidence === "passed" && outcome !== "pass" ? "missing" : evidence;
const guard = guardV2?.result();
const guardResult = guard?.status === "passed" ? `passed:${guard.action}` : guard?.status;
writeSync(RESULT_FD, `${outcome}:${count}${result ? `:${result}` : ""}${guardResult ? `:guard=${guardResult}` : ""}\n`);
