import strict from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import { relative } from "node:path";
import { readRegularFile } from "./quality-plan.mjs";
import { verifyPaymentEvidence } from "./quality-payment-evidence.mjs";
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

function readPaymentDescriptor(root, path) {
  try {
    const { issue, contents } = readRegularFile(root, relative(root, path), 64 * 1024);
    if (issue) return;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(contents);
    const exported = /^\s*export\s+default\s+(\{[\s\S]*\})\s*;?\s*$/.exec(text);
    if (exported) return JSON.parse(exported[1]);
  } catch {
    // Never execute the descriptor or print its raw source.
  }
}

async function run() {
  const [, , path, capabilities, mode] = process.argv;
  if (mode === "payments") {
    const root = process.cwd();
    const selected = readPaymentDescriptor(root, path);
    const modules = JSON.parse(readFileSync(0, "utf8"));
    globalThis.fetch = () => Promise.reject(new Error("Offline payment evidence uses the supplied purchase double."));
    const { outcome, assertions, phase } = await verifyPaymentEvidence(root, selected, modules);
    return `${outcome}:${assertions}${phase ? `:${phase}` : ""}\n`;
  }
  globalThis[sampleAdapter] = false;
  const gameplay = mode === "gameplay" ? createGameplayEvidence(JSON.parse(readFileSync(0, "utf8"))) : null;
  const scenario = await loadScenario(path);
  const [outcome, count] = scenario ? await exercise(scenario, JSON.parse(capabilities), gameplay) : ["unloadable", 0];
  const evidence = gameplay?.result();
  const result = evidence === "passed" && outcome !== "pass" ? "missing" : evidence;
  return `${outcome}:${count}${result ? `:${result}` : ""}\n`;
}

writeSync(RESULT_FD, await run());
