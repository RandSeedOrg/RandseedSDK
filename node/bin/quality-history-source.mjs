import { matchingEnd, withoutNestedFunctions } from "./quality-room-source.mjs";
import {
  boundedMatches, exactSymbol, namedOutcomeBody, outcomeImports, relativeOutcomeModule,
} from "./quality-result-source.mjs";

const SDK_HISTORY = "fetchPlayerMatchHistory";
const SDK_PACKAGE = "@randseed/game-sdk";
const MAX_FINDINGS = 24;

function historyImports(snapshot) {
  return [...outcomeImports(snapshot)]
    .filter(binding => binding.specifier === SDK_PACKAGE && binding.imported === SDK_HISTORY)
    .map(binding => binding.local);
}

function wrapsPlayerHistory(snapshot, name) {
  const block = namedOutcomeBody(snapshot, name, true);
  if (!block) return false;
  const body = snapshot.code.slice(block.start, block.end);
  return historyImports(snapshot).some(local => new RegExp(
    "\\breturn(?:\\s+await)?\\s+" + exactSymbol(local) + "\\s*\\(", "m",
  ).test(body));
}

function archiveCalls(snapshot, modules) {
  const calls = historyImports(snapshot);
  for (const binding of outcomeImports(snapshot)) {
    const target = relativeOutcomeModule(snapshot, binding.specifier, modules);
    if (target && wrapsPlayerHistory(target, binding.imported)) calls.push(binding.local);
  }
  return new Set(calls);
}

function updatesHistory(code) {
  return /\.\s*items\b/.test(code)
    && /(?:\b(?:set|update|patch)\w*History\s*\(|\bhistory\s*:)/.test(code);
}

function emptyRejectionAt(code, successEnd) {
  const tail = code.slice(successEnd, successEnd + 512);
  const handler = /^\s*\.\s*catch\s*\(\s*(?:\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(?:\{\s*(?:return\s*;)?\s*\}|\[\s*\]|(?:undefined|void\s+0)\b)\s*\)/.exec(tail);
  return handler ? successEnd + handler[0].indexOf("catch") : null;
}

function* silentHistoryReads(code, name) {
  const call = new RegExp("(?<![\\w$.])" + exactSymbol(name) + "\\s*\\(", "g");
  for (const match of boundedMatches(code, call)) {
    const argumentsEnd = matchingEnd(code, match.index + match[0].length - 1);
    if (argumentsEnd < 0) continue;
    const then = /^\s*\.\s*then\s*\(/.exec(code.slice(argumentsEnd, argumentsEnd + 128));
    if (!then) continue;
    const open = argumentsEnd + then[0].length - 1;
    const successEnd = matchingEnd(code, open);
    if (successEnd < 0 || !updatesHistory(code.slice(open, successEnd))) continue;
    const index = emptyRejectionAt(code, successEnd);
    if (index !== null) yield index;
  }
}

function silentCatchAt(code, tryEnd) {
  const catchHead = /^\s*catch\s*(?:\(\s*[\w$]+\s*\))?\s*\{/.exec(code.slice(tryEnd, tryEnd + 128));
  if (!catchHead) return null;
  const open = tryEnd + catchHead[0].length - 1;
  const end = matchingEnd(code, open, Math.min(code.length, open + 256));
  if (end < 0) return null;
  const body = code.slice(open + 1, end - 1);
  return /^\s*(?:return(?:\s+undefined|\s*\[\s*\])?\s*;?)?\s*$/.test(body)
    ? tryEnd + catchHead[0].indexOf("catch") : null;
}

function* silentAwaitedReads(code, name) {
  const declaration = new RegExp(
    "\\b(?:const|let)\\s+([\\w$]+)\\s*=\\s*await\\s+" + exactSymbol(name) + "\\s*\\(", "g",
  );
  for (const attempt of boundedMatches(code, /\btry\s*\{/g)) {
    const open = attempt.index + attempt[0].length - 1;
    const end = matchingEnd(code, open);
    if (end < 0) continue;
    const index = silentCatchAt(code, end);
    if (index === null) continue;
    const body = withoutNestedFunctions(code.slice(open, end));
    for (const call of boundedMatches(body, declaration)) {
      const argsEnd = matchingEnd(body, call.index + call[0].length - 1);
      if (argsEnd < 0) continue;
      const after = body.slice(argsEnd);
      const rows = new RegExp("(?<![\\w$.])" + exactSymbol(call[1]) + "\\s*\\??\\.\\s*items\\b");
      if (rows.test(after) && updatesHistory(after)) yield index;
    }
  }
}

export function historyCoverage(snapshots, { serverSource }) {
  const modules = new Map(snapshots.map(snapshot => [snapshot.file, snapshot]));
  const findings = [];
  for (const snapshot of snapshots) {
    if (serverSource(snapshot.file)) continue;
    for (const name of archiveCalls(snapshot, modules)) {
      const sites = new Set([...silentHistoryReads(snapshot.code, name), ...silentAwaitedReads(snapshot.code, name)]);
      for (const index of sites) {
        findings.push({
          snapshot,
          index,
          code: "SOURCE_ROOM_HISTORY_READBACK",
          reason: "The player Match Archive request updates history on success and silently discards its rejection.",
          action: "Expose Archive read errors separately from an empty history and provide a retry. Reconcile an authoritative first terminal snapshot for the current participant independently of rating, then verify an actual Archive read after refresh.",
        });
        if (findings.length >= MAX_FINDINGS) return findings;
      }
    }
  }
  return findings;
}
