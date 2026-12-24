import { boundedMatches, exactSymbol, outcomeImports, relativeOutcomeModule } from "./quality-result-source.mjs";
import { callableBody, matchingEnd, withoutNestedFunctions } from "./quality-room-source.mjs";

const RECEIPT = "SOURCE_ROOM_SCENARIO_RECEIPT_UNVERIFIED";
const GUARD = "SOURCE_ROOM_SCENARIO_GUARD_UNVERIFIED";
const RECOVERY = "SOURCE_ROOM_SCENARIO_RECOVERY_UNVERIFIED";
const CLIENT = "SOURCE_ROOM_SCENARIO_CLIENT_UNVERIFIED";
const MAX_FINDINGS = 24;
const HELPERS = new Map([
  ["verifyWalletRecovery", "wallet"], ["verifyDataDependencyRecovery", "wallet"],
  ["verifyRoomConnectionLifecycle", "client"],
]);

function guidance(repair, scenarios, ...acceptanceCriteria) {
  return { repairSteps: [repair], scenarios, acceptanceCriteria };
}

export const scenarioEvidenceGuidance = [
  [RECEIPT, guidance("Bind the actual browser action executor and server handler. Substitute only the transport. Observe the receipt for the submitted action ID.", ["cold-start", "slow-io", "multi-room"],
    "HTTP 202, a missing receipt and an unrelated ID all leave the action unconfirmed.",
    "A matching rejection produces no effect. A matching applied receipt confirms exactly one effect.")],
  [GUARD, guidance("Use the current authoritative Guard through the actual client for guarded actions. Preserve strict tick handling for actions that do not require a Guard.", ["cold-start", "multi-room"],
    "Missing or stale Guard evidence cannot authorize effects. The real browser executor sends the valid current Guard with the intended action and checks its matching receipt.")],
  [RECOVERY, guidance("Advance controlled time through the real recovery cadence. Delay a successful storage read and retain the app's retry throttle.", ["cold-start", "slow-io"],
    "The read crosses the initial budget, unrelated work continues, and dependent actions stay gated until a fresh authoritative result settles.",
    "The recovery path reopens without clearing production retry state or replaying the original intent.")],
  [CLIENT, guidance("Run the actual game Room controller and browser action executor with a local transport double. Capture effective client options and actual transport calls.", ["multi-room"],
    "Readiness and current snapshot jointly enable input. Stale connections cannot unlock it.",
    "Admission, send, receipt and disconnect evidence comes from the transport boundary rather than fixture counters.")],
];
const REASONS = {
  [RECEIPT]: "The bound scenario can report an action outcome without a matching authoritative receipt.",
  [GUARD]: "The bound scenario can omit the current Guard and submit a legacy action envelope for a declared guarded action.",
  [RECOVERY]: "The bound scenario clears the game's retry scheduling state before invoking the recovery tick.",
  [CLIENT]: "The bound scenario declares RoomClient options and increments its own send count inside the action driver.",
};

function callArguments(snapshot, name) {
  const pattern = new RegExp("(?<![\\w$.])" + exactSymbol(name) + "\\s*\\(", "g");
  const results = [];
  for (const call of boundedMatches(snapshot.code, pattern)) {
    const open = call.index + call[0].length - 1;
    const end = matchingEnd(snapshot.code, open, Math.min(snapshot.code.length, open + 1024));
    if (end > 0) results.push(snapshot.code.slice(open + 1, end - 1));
  }
  return results;
}

function driverBindings(snapshot, modules) {
  const imports = [...outcomeImports(snapshot)];
  const drivers = [];
  for (const helper of imports.filter(item => HELPERS.has(item.imported))) {
    for (const args of callArguments(snapshot, helper.local)) {
      const words = new Set(args.match(/[\w$]+/g));
      const kind = HELPERS.get(helper.imported);
      const linked = imports.filter(item => !HELPERS.has(item.imported) && words.has(item.local))
        .map(binding => relativeOutcomeModule(snapshot, binding.specifier, modules))
        .filter(target => target && [...target.scenarios].some(id => snapshot.scenarios.has(id)));
      drivers.push(...[snapshot, ...linked].map(item => ({ kind, snapshot: item })));
    }
  }
  return drivers;
}

function receiptGap({ code, source }) {
  const binding = /\b(?:const|let)\s+([\w$]+)\s*=\s*(?:\(?\s*[\w$]+\s*\.\s*actionResults\b|await\s+[\w$]+\s*\.\s*sendAction\s*\()/g;
  for (const match of boundedMatches(code, binding)) {
    const tail = code.slice(match.index + match[0].length, match.index + 650);
    const fallback = new RegExp("\\bstatus\\s*:\\s*" + exactSymbol(match[1]) + "\\s*\\??\\.\\s*status\\s*(?:\\?\\?|\\|\\|)").exec(tail);
    const offset = match.index + match[0].length + (fallback?.index ?? 0) + (fallback?.[0].length ?? 0);
    if (fallback && /^\s*(['"])(?:rejected|applied)\1/.test(source.slice(offset, offset + 80))) return offset;
    const unkeyed = /^\s*(?:\?\.)?\[\s*0\s*\]/.test(tail);
    const outcome = /\bstatus\s*:\s*[\w$]+\s*\??\.\s*status/.test(tail);
    if (unkeyed && outcome && !/\bactionId\b/.test(tail)) return match.index;
  }
  for (const attempt of boundedMatches(code, /\btry\s*\{/g)) {
    const open = attempt.index + attempt[0].length - 1;
    const end = matchingEnd(code, open, Math.min(code.length, open + 1024));
    if (end < 0 || !/\bawait\s+[\w$]+\s*\.\s*(?:tick|sendAction)\s*\(/.test(withoutNestedFunctions(code.slice(open, end)))) continue;
    const handler = /^\s*catch\s*(?:\([^)]{0,120}\))?\s*\{\s*return\s*\{\s*status\s*:/.exec(code.slice(end, end + 240));
    if (handler && /^\s*(['"])(?:rejected|applied)\1/.test(source.slice(end + handler[0].length, end + 320))) return end;
  }
}

function guardGap({ code, source }, declared) {
  if (!/\bactionResults\b/.test(code)) return;
  const legacy = /\.\.\.\s*\(\s*([\w$]+)\s*\?\s*\{\s*\}\s*:\s*\{\s*actionSchemaId\s*:/g;
  for (const match of boundedMatches(code, legacy)) {
    const tail = code.slice(match.index, match.index + 640);
    const action = /\baction\s*:/.exec(tail);
    const guard = new RegExp("\\b" + exactSymbol(match[1]) + "\\s*\\?\\s*\\{\\s*actionGuard\\s*:");
    if (!action || !guard.test(tail)) continue;
    const index = match.index + action.index + action[0].length;
    const name = /^\s*(['"])([a-z0-9_]{1,64})\1/.exec(source.slice(index, index + 90))?.[2];
    if (name && declared.has(name)) return match.index;
  }
}

function arrayContents(snapshot, start) {
  const end = matchingEnd(snapshot.code, start, Math.min(snapshot.code.length, start + 2048));
  return end > start ? snapshot.source.slice(start + 1, end - 1) : "";
}

function guardArray(snapshot, name, modules) {
  for (let hop = 0; snapshot && hop < 4; hop += 1) {
    const symbol = exactSymbol(name);
    const list = new RegExp((hop ? "\\bexport\\s+" : "\\b") + "const\\s+" + symbol + "\\s*=\\s*\\[").exec(snapshot.code);
    if (list) return arrayContents(snapshot, list.index + list[0].length - 1);
    if (hop && !new RegExp("\\bexport\\s*\\{[^{}]{0,1400}(?<![\\w$])" + symbol + "(?![\\w$])[^{}]{0,1400}\\}").test(snapshot.code)) break;
    const binding = [...outcomeImports(snapshot)].find(item => item.local === name);
    snapshot = binding && relativeOutcomeModule(snapshot, binding.specifier, modules);
    name = binding?.imported;
  }
  return "";
}

function knownGuards(snapshots, { gameplay, serverSource }) {
  const declared = new Set(gameplay?.gameplayMode === "state-based" ? gameplay.actions : gameplay?.actions?.["state-based"]);
  const modules = new Map(snapshots.map(snapshot => [snapshot.file, snapshot]));
  for (const snapshot of snapshots.filter(item => serverSource(item.file))) {
    const manifest = /\bguardedHumanActions\s*:\s*\[(?:\s*\.\.\.\s*([\w$]+))?/.exec(snapshot.code);
    if (!manifest) continue;
    const start = manifest.index + manifest[0].indexOf("[");
    const list = manifest[1] ? guardArray(snapshot, manifest[1], modules) : arrayContents(snapshot, start);
    for (const item of list.split(",")) {
      const name = /^(['"])([a-z0-9_]{1,64})\1$/.exec(item.trim())?.[2];
      if (name) declared.add(name);
    }
  }
  return declared;
}

function recoveryGap(snapshot, modules) {
  const reset = /\b([\w$]*(?:retry|throttl|hydrat)[\w$]*)\s*\.\s*delete\s*\(/gi;
  const imports = new Set([...outcomeImports(snapshot)].filter(item => item.specifier.startsWith("../")
    && !relativeOutcomeModule(snapshot, item.specifier, modules)).map(item => item.local));
  for (const match of boundedMatches(snapshot.code, reset)) {
    const before = snapshot.code.slice(Math.max(0, match.index - 220), match.index);
    const after = snapshot.code.slice(match.index, match.index + 280);
    if (imports.has(match[1]) && /\b(?:async|function)\b[^{}]{0,190}\{[^{}]*$/.test(before)
      && /\bawait\s+[\w$]+\s*\.\s*tick\s*\(/.test(after)) return match.index;
  }
}

function clientGap({ code }) {
  const options = /\b[\w$]+\s*=\s*\{[^{}]{0,400}\bobservationProtocol\s*:\s*[12]\b/.test(code);
  if (!options) return;
  const attempt = /\battemptAction\s*\(/.exec(code);
  const block = attempt && callableBody(code, attempt.index + attempt[0].length - 1);
  if (!block) return;
  const body = code.slice(block.start, block.end);
  const sent = /\b([\w$]+)\s*(?:\+\+|\+=\s*1\b)/.exec(body);
  if (!sent || /\bsendAction\s*\(/.test(body)) return;
  const observed = new RegExp("\\bactions\\s*(?:[:,}])\\s*" + (sent[1] === "actions" ? "" : exactSymbol(sent[1])));
  if (observed.test(code.slice(block.end))) return block.start + sent.index;
}

export function scenarioEvidenceCoverage(snapshots, context) {
  const modules = new Map((context.scenarioSnapshots ?? []).map(snapshot => [snapshot.file, snapshot]));
  if (!modules.size) return [];
  const declared = knownGuards(snapshots, context);
  const seen = new Set();
  const findings = [];
  const drivers = [...modules.values()].flatMap(snapshot => driverBindings(snapshot, modules));
  const entries = [...modules.values()].filter(snapshot => [...snapshot.scenarios]
    .some(id => snapshot.file === "test/randseed/" + id + ".test.mjs"));
  for (const linked of [...drivers, ...entries.map(snapshot => ({ kind: "direct", snapshot }))]) {
    const { snapshot, kind } = linked;
    const candidates = [[RECEIPT, receiptGap(snapshot)]];
    if (kind === "client") candidates.push([CLIENT, clientGap(snapshot)]);
    if (kind === "wallet") candidates.push([GUARD, guardGap(snapshot, declared)], [RECOVERY, recoveryGap(snapshot, modules)]);
    for (const [code, index] of candidates) {
      const key = code + "|" + snapshot.file;
      if (index === undefined || seen.has(key)) continue;
      seen.add(key);
      const action = scenarioEvidenceGuidance.find(([name]) => name === code)[1].repairSteps[0];
      findings.push({ snapshot, index, code, reason: REASONS[code], action });
      if (findings.length >= MAX_FINDINGS) return findings;
    }
  }
  return findings;
}
