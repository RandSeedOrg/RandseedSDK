import strict from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { createGameplayEvidence } from "./quality-gameplay.mjs";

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

async function exercise(scenario, capabilities, gameplay) {
  const state = { count: 0, failed: false, skipped: false };
  await test("RandSeed quality scenario", async () => {
    try {
      await scenario({
        assert: countedAssertions(state),
        capabilities: Object.freeze(capabilities),
        ...(gameplay ? { gameplay: gameplay.api } : {}),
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

const [, , path, capabilities, hasGameplay] = process.argv;
globalThis[sampleAdapter] = false;
const gameplay = hasGameplay === "gameplay" ? createGameplayEvidence(JSON.parse(readFileSync(0, "utf8"))) : null;
const scenario = await loadScenario(path);
const [outcome, count] = scenario ? await exercise(scenario, JSON.parse(capabilities), gameplay) : ["unloadable", 0];
const evidence = gameplay?.result();
const result = evidence === "passed" && outcome !== "pass" ? "missing" : evidence;
writeSync(RESULT_FD, `${outcome}:${count}${result ? `:${result}` : ""}\n`);
