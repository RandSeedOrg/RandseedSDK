import strict from "node:assert/strict";
import { readFileSync, writeSync } from "node:fs";
import { relative } from "node:path";
import { readRegularFile } from "./quality-plan.mjs";
import { verifyPaymentEvidence } from "./quality-payment-evidence.mjs";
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
  const [, , path, capabilities, mode, hasGuard, hasClock] = process.argv;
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
  return fields.filter(value => value !== undefined).join(":") + "\n";
}

writeSync(RESULT_FD, await run());
