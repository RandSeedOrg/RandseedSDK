import { posix } from "node:path";
import { callableBody, matchingEnd, withoutNestedFunctions } from "./quality-room-source.mjs";
import { readBudgetEvidence } from "./quality-review-source.mjs";

const SOURCE_SUFFIXES = ["", ".ts", ".js", ".mts", ".mjs"];
const MAX_BODY = 4_096;
const NAME = "[\\w$]+";
const escape = value => value.replace(/\$/g, "\\$");

function localFunction(snapshot, name, exported = false) {
  const prefix = exported ? "export\\s+" : "(?:export\\s+)?";
  const declaration = new RegExp("^" + prefix + "(?:async\\s+)?function\\s+" + escape(name) + "\\s*\\(", "gm");
  const match = declaration.exec(snapshot.code);
  if (!match || declaration.test(snapshot.code)) return;
  const open = match.index + match[0].length - 1;
  const block = callableBody(snapshot.code, open);
  if (!block || block.end - block.start > MAX_BODY) return;
  const args = snapshot.code.slice(open + 1, block.paramsEnd - 1).split(",");
  const params = args.map(arg => /^\s*([\w$]+)\s*(?=[:?=]|$)/.exec(arg)?.[1]);
  const body = withoutNestedFunctions(snapshot.code.slice(block.start, block.end - 1));
  return { snapshot, name, params, body, source: snapshot.source.slice(block.start, block.end - 1) };
}

function importedFunction(snapshot, name, modules) {
  const pattern = /^import\s*\{([\w$, \r\n\t]+)\}\s*from\b/gm;
  let scanned = 0;
  for (const match of snapshot.code.matchAll(pattern)) {
    if (scanned++ === 64) return;
    const parts = match[1].split(",").slice(0, 64).map(part => /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim()));
    const found = parts.find(part => (part?.[2] ?? part?.[1]) === name);
    if (!found) continue;
    const offset = match.index + match[0].length;
    const specifier = /^\s*(['"])(\.{1,2}\/[a-z0-9_./-]+)\1/i.exec(snapshot.source.slice(offset, offset + 300))?.[2];
    if (!specifier) return;
    const target = posix.join(posix.dirname(snapshot.file), specifier);
    const matches = SOURCE_SUFFIXES.map(ext => modules.get(target + ext)).filter(Boolean);
    if (matches.length === 1) return localFunction(matches[0], found[1], true);
    return;
  }
}

function findFunction(snapshot, name, modules) {
  return localFunction(snapshot, name) ?? importedFunction(snapshot, name, modules);
}

function waitPredecessor(snapshot, evidence, modules) {
  const before = snapshot.code.slice(evidence.bodyStart, evidence.flushStart);
  const statement = /(?:^|[;{}])\s*(?:(?:const|let)\s+([\w$]+)\s*=\s*)?$/.exec(before);
  if (!statement) return;
  const result = statement[1];
  if (result && new RegExp("\\b" + escape(result) + "\\b").test(snapshot.code.slice(evidence.flushEnd, evidence.bodyEnd))) return;
  const wait = /^await\s+([\w$]+)\s*\(\s*([\w$]+)\s*,/.exec(snapshot.code.slice(evidence.flushStart, evidence.flushEnd));
  if (!wait) return;
  const helper = findFunction(snapshot, wait[1], modules);
  if (!helper?.params[0] || !helper.params[1] || /\breturn[ \t]+[^;\s]/.test(helper.body)) return;
  const [actor, budget] = helper.params.map(escape);
  const pending = new RegExp("\\bif\\s*\\(\\s*!\\s*(" + NAME + ")\\s*\\(\\s*" + actor + "\\s*\\)\\s*\\)\\s*(?:\\{\\s*)?return\\s*;").exec(helper.body)?.[1];
  if (!pending) return;
  const predicate = findFunction(helper.snapshot, pending, modules);
  if (!predicate?.params[0]) return;
  const member = escape(predicate.params[0]);
  if (!new RegExp("\\b[\\w$]*(?:pending|inflight)[\\w$]*\\.has\\(\\s*" + member + "\\s*\\)", "i").test(predicate.body)) return;
  const cached = "(?:[\\w$]*inflight[\\w$]*\\.get\\(\\s*" + actor + "\\s*\\)\\s*\\?\\?\\s*)?";
  const job = new RegExp("\\bconst\\s+(" + NAME + ")\\s*=\\s*" + cached +
    "[\\w$]*(?:flush|write|persist)[\\w$]*\\(\\s*" + actor + "\\s*\\)", "i").exec(helper.body)?.[1];
  if (!job) return;
  const discarded = new RegExp("(?:^|[;}]|\\n)\\s*await\\s+[\\w$]*(?:timeout|deadline|budget)[\\w$]*\\(\\s*" +
    escape(job) + ",[^;]{0,200}\\b" + budget + "\\b", "i").test(helper.body);
  if (discarded) return { actor: wait[2], predicate };
}

function authoritativeRead(code, { index, bodyEnd }, actor) {
  const prefix = code.slice(Math.max(0, index - 256), index);
  const assignment = /\b(?:const|let)\s+([\w$]+)\s*=\s*await\s+[\w$.]+\s*\(\s*$/.exec(prefix);
  if (!assignment) return false;
  const operation = /^[\w$.\s]+\.\s*get\s*(?:<[^<>;\r\n]{1,160}>)?\s*\(/.exec(code.slice(index, index + 256));
  if (!operation) return false;
  const open = index + operation[0].length - 1;
  const end = matchingEnd(code, open, Math.min(code.length, open + MAX_BODY));
  if (end < 0) return false;
  const identity = escape(actor);
  if (!new RegExp("^\\s*[\\w$]+\\s*,\\s*" + identity + "\\s*$").test(code.slice(open + 1, end - 1))) return false;
  const result = escape(assignment[1]);
  const tail = code.slice(end, Math.min(bodyEnd, end + MAX_BODY));
  const readsRecord = new RegExp("\\b" + result + "\\s*\\.\\s*(?:value|revision|deleted)\\b").test(tail);
  const writesSubject = new RegExp("\\.set\\(\\s*" + identity + "\\b").test(tail);
  return new RegExp("\\breturn\\s+" + result + "\\b").test(tail) || (readsRecord && writesSubject);
}

function failureObject(code, source) {
  const shape = /^\s*\{\s*status\s*:/.exec(code);
  return Boolean(shape && /^\s*(['"])(?:read_failed|unverified|unavailable)\1/.test(source.slice(shape[0].length)));
}

function failureHelper(helper) {
  const returned = /^\s*return[ \t]+/.exec(helper.body);
  if (!returned) return false;
  const start = returned[0].length;
  return failureObject(helper.body.slice(start), helper.source.slice(start));
}

function stopsRead(snapshot, modules, evidence, { actor, predicate }) {
  const code = snapshot.code.slice(evidence.flushEnd, evidence.index);
  const condition = new RegExp("\\bif\\s*\\(\\s*(?:!\\s*[\\w$]*disabled[\\w$]*\\(\\s*\\)\\s*&&\\s*)?(" + NAME +
    ")\\s*\\(\\s*" + escape(actor) + "\\s*\\)\\s*\\)\\s*(?:\\{\\s*)?(?:return\\b|throw\\b)", "gi");
  for (const branch of code.matchAll(condition)) {
    const braces = code.slice(0, branch.index).match(/[{}]/g) ?? [];
    if (braces.reduce((depth, item) => depth + (item === "{" ? 1 : -1), 0) !== 0) continue;
    const actual = findFunction(snapshot, branch[1], modules);
    if (actual?.snapshot !== predicate.snapshot || actual.name !== predicate.name) continue;
    const tail = code.slice(branch.index + branch[0].length);
    if (branch[0].endsWith("throw") || /^\s*(?:;|null\b|undefined\b)/.test(tail)) return true;
    const helperName = /^\s*([\w$]+)\s*\(/.exec(tail)?.[1];
    const helper = helperName && findFunction(snapshot, helperName, modules);
    if (helper && failureHelper(helper)) return true;
    const sourceStart = evidence.flushEnd + branch.index + branch[0].length;
    if (failureObject(tail, snapshot.source.slice(sourceStart, sourceStart + 200))) return true;
  }
  return false;
}

export function writeReadFinding(snapshots, serverSource) {
  const modules = new Map(snapshots.map(snapshot => [snapshot.file, snapshot]));
  for (const snapshot of snapshots) {
    if (!serverSource(snapshot.file)) continue;
    for (const evidence of readBudgetEvidence(snapshot.code)) {
      const wait = waitPredecessor(snapshot, evidence, modules);
      if (!wait || !authoritativeRead(snapshot.code, evidence, wait.actor)) continue;
      if (!stopsRead(snapshot, modules, evidence, wait)) return { snapshot, index: evidence.index };
    }
  }
}
