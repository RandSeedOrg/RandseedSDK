import assert from "node:assert/strict";
import test from "node:test";
import { scenarioEvidenceCoverage, scenarioEvidenceGuidance } from "../bin/quality-scenario-source.mjs";

const COLD = "cold-start";
const MULTI = "multi-room";
const RECEIPT = "SOURCE_ROOM_SCENARIO_RECEIPT_UNVERIFIED";
const GUARD = "SOURCE_ROOM_SCENARIO_GUARD_UNVERIFIED";
const RECOVERY = "SOURCE_ROOM_SCENARIO_RECOVERY_UNVERIFIED";
const CLIENT = "SOURCE_ROOM_SCENARIO_CLIENT_UNVERIFIED";

function snapshot(file, source, scenarios = []) {
  const code = source.replace(/\/\*[\s\S]*?\*\/|'[^'\n]*'|"[^"\n]*"/g, value => value.replace(/[^\n]/g, " "));
  return { file, source, code, lineCount: source.split("\n").length, scenarios: new Set(scenarios) };
}

const coldEntry = snapshot("test/randseed/cold-start.test.mjs", `
import { verifyDataDependencyRecovery as verify } from "./standard.mjs";
import { bindRecovery as create } from "./custom.mjs";
import { anotherDriver } from "./irrelevant.mjs";
export default context => verify(context, create());
`, [COLD]);
const wallet = `
import { recoveryRetryTimes } from "../../build/quality.mjs";
export function bindRecovery() {
  const stepTick = async (inputs) => {
    recoveryRetryTimes.delete(actor);
    return await actualServer.tick({ inputs }, state);
  };
  return {
    async attempt(request) {
      const fromView = currentView.actionGuards.purchase;
      const result = await stepTick([{
        actionId: request.id,
        ...(fromView ? {} : { actionSchemaId: "v1" }),
        data: { action: "purchase", ...(fromView ? { actionGuard: fromView } : {}) },
      }]);
      const ack = (result.actionResults || []).find(row => row.actionId === request.id);
      return { status: ack?.status ?? "rejected" };
    },
  };
}`;
const server = [
  snapshot("server/manifest.ts", `import { guarded as selected } from "./guard-barrel.ts";
export const manifest = { guardedHumanActions: [...selected] };`),
  snapshot("server/guard-barrel.ts", 'import { guarded } from "./bound-list";\nexport { guarded };'),
  snapshot("server/bound-list.ts", 'import { required as guarded } from "./guard-list.ts";\nexport { guarded };'),
  snapshot("server/guard-list.ts", 'export const required = ["purchase"] as const;'),
];

function walletFindings(driver = wallet, production = server) {
  const bound = snapshot("test/randseed/custom.mjs", driver, [COLD]);
  const irrelevant = snapshot("test/randseed/irrelevant.mjs", wallet, [COLD]);
  const scenarioSnapshots = [coldEntry, bound, irrelevant];
  return scenarioEvidenceCoverage(production, { scenarioSnapshots, serverSource: file => file.startsWith("server/") });
}

test("locates masked receipts, substituted Guard envelopes and disabled recovery cadence in a bound driver", () => {
  const findings = walletFindings();
  assert.deepEqual(findings.map(item => item.code), [RECEIPT, GUARD, RECOVERY]);
  for (const item of findings) {
    assert.equal(item.snapshot.file, "test/randseed/custom.mjs");
    assert.ok(item.index >= 0 && item.index < item.snapshot.source.length);
    assert.ok(scenarioEvidenceGuidance.some(([code]) => item.code === code));
  }
  assert.doesNotMatch(findings[0].reason + findings[0].action, /purchase|actualServer/);
});

test("preserves unresolved receipts, ordinary data doubles and strict-tick actions", () => {
  const repaired = wallet.replace('?? "rejected"', '?? "unresolved"')
    .replace('recoveryRetryTimes.delete(actor);', 'fakeTime.advance(1250);')
    .replace('...(fromView ? {} : { actionSchemaId: "v1" }),', 'ifGuardUnavailableNoDispatch,');
  assert.deepEqual(walletFindings(repaired), []);
  assert.ok(!walletFindings(wallet, []).some(item => item.code === GUARD));
  assert.deepEqual(walletFindings(repaired.replace('fakeTime.advance(1250);', '/* recoveryRetryTimes.delete(actor); */')), []);
  assert.deepEqual(walletFindings(wallet.replace('fromView ? {} : { actionSchemaId: "v1" }', '{ actionGuard: fromView }')
    .replace('import { recoveryRetryTimes } from "../../build/quality.mjs";', 'import { recoveryRetryTimes } from "./time-double.mjs";')
    .replace('?? "rejected"', '?? "unresolved"')), []);
});

test("retains a finding when a fallback masks an exception or uses a result without verifying its ID", () => {
  const bad = wallet.replace(/const ack[\s\S]*?\n    },/, `try { await transport.sendAction(input); }
      catch { return { status: "rejected" }; }
    },`);
  assert.ok(walletFindings(bad).some(item => item.code === RECEIPT));
  const unkeyed = wallet.replace('(result.actionResults || []).find(row => row.actionId === request.id)', 'result.actionResults?.[0]')
    .replace(' ?? "rejected"', "");
  assert.ok(walletFindings(unkeyed).some(item => item.code === RECEIPT));
  assert.ok(!walletFindings(bad.replace("transport.sendAction", "storage.refresh")).some(item => item.code === RECEIPT));
});

test("distinguishes driver-owned client options and send counts from an injected transport boundary", () => {
  const entry = snapshot("test/randseed/multi-room.test.mjs", `
import { verifyRoomConnectionLifecycle } from "./standard.mjs";
import { driver } from "./driver.mjs";
export default context => verifyRoomConnectionLifecycle(context, { createDriver: driver });
`, [MULTI]);
  const wire = `
const effectiveOptions = { observationProtocol: 2 };
let sent = 0;
export function driver() {
  return {
    async attemptAction() { if (tracker.ready()) sent += 1; },
    observe() { return { actions: sent, options: effectiveOptions }; },
  };
}`;
  const scan = source => scenarioEvidenceCoverage([], {
    scenarioSnapshots: [entry, snapshot("test/randseed/driver.mjs", source, [MULTI])], serverSource: () => false,
  });
  assert.deepEqual(scan(wire).map(item => item.code), [CLIENT]);
  assert.deepEqual(scan(wire + "\nfunction unrelated() { otherClient.sendAction(intent); }").map(item => item.code), [CLIENT]);
  assert.deepEqual(scan(wire.replace("sent += 1", "return currentClient.sendAction(intent)")), []);
  assert.deepEqual(scan(wire.replace("{ observationProtocol: 2 }", "transport.effectiveOptions()")), []);
});

test("checks a directly selected slow-io scenario without a supplied helper", () => {
  const source = `
export default async function exercise(context) {
  const result = await currentClient.sendAction(intent);
  return { status: result?.status ?? "rejected" };
}`;
  const scan = (body, file = "test/randseed/slow-io.test.mjs") => scenarioEvidenceCoverage([], {
    scenarioSnapshots: [snapshot(file, body, ["slow-io"])], serverSource: () => false,
  });
  assert.deepEqual(scan(source).map(item => item.code), [RECEIPT]);
  assert.deepEqual(scan(source.replace('?? "rejected"', '?? "unresolved"')), []);
  assert.deepEqual(scan(source, "test/randseed/unrelated.mjs"), []);
});
