import strict from "node:assert/strict";
import { writeSync } from "node:fs";
import test from "node:test";
import { pathToFileURL } from "node:url";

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

async function exercise(scenario, capabilities) {
  const state = { count: 0, failed: false, skipped: false };
  await test("RandSeed quality scenario", async () => {
    try {
      await scenario({
        assert: countedAssertions(state),
        capabilities: Object.freeze(capabilities),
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

const [, , path, capabilities] = process.argv;
globalThis[sampleAdapter] = false;
const scenario = await loadScenario(path);
const [outcome, count] = scenario ? await exercise(scenario, JSON.parse(capabilities)) : ["unloadable", 0];
writeSync(RESULT_FD, `${outcome}:${count}\n`);
