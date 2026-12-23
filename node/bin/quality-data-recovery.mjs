import { posix } from "node:path";
import { callableBody, matchingEnd, roomBodies } from "./quality-room-source.mjs";

const REVIEW = "SOURCE_ROOM_DATA_RECOVERY_REVIEW";
const REQUIRED = "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED";
const MAX_MATCHES = 64;
const MAX_SCOPE = 8192;
const MAX_FINDINGS = 64;
const SOURCE_SUFFIXES = ["", ".ts", ".js", ".mts", ".mjs", ".cts", ".cjs"];
const IMPORT = /^import\s*\{([\w$,\s]+)\}\s*from\b/gm;
const FUNCTION = /^(export\s+)?(?:async\s+)?function\s+([\w$]+)\s*(?:<[^\r\n<>]{1,100}>)?\s*\(/gm;
const CLIENT = /^(export\s+)?const\s+([\w$]+)\s*=\s*new\s+([\w$]+)\s*\(/gm;
const READ = /\b(?:const|let)\s+([\w$]+)\s*=\s*await\s+(?:([\w$]+)\s*\(\s*|Promise\s*\.\s*race(?:<[^<>;]{1,160}>)?\s*\(\s*\[\s*)(([\w$]+)\s*\.\s*data\s*\.\s*get)\s*(?:<[^;<>\r\n]{1,160}>)?\s*\(/g;
const LOAD = /\bconst\s+([\w$]+)\s*=\s*await\s+([\w$]+)\s*\(/g;
const TIMER = /\bsetTimeout\s*\(\s*\(\s*\)\s*=>\s*[\w$]+\s*\(\s*([\w$]+)\s*\)/;
const escape = name => name.replace(/\$/g, "\\$");

const guidance = {
  repairSteps: [
    "Keep an authoritative read associated with its game, environment, Room, subject and record key after a callback budget expires.",
    "Bound concurrent reads for that scope. Coalesce redundant attempts or confirm cancellation before starting a replacement.",
    "Apply a completed read only to its current scope and revision. Keep dependent actions gated, preserve unrelated progress, and require a new explicit intent after a definitive rejection.",
  ],
  scenarios: ["cold-start", "slow-io"],
  tools: ["verifyDataDependencyRecovery (protocol/quality/data-dependency-recovery.mjs) or equivalent game-bound assertions"],
  acceptanceCriteria: [
    "Advance normal game events through a successful 2300 ms read with shorter callback budgets. Recovery needs no manual retry or cleared timing state.",
    "Old revisions and results from replaced Rooms cannot unlock actions. Redundant requests stay bounded and unrelated actions still progress.",
    "A fresh Guard permits only a new explicit intent. Use the action ID observed on dispatch. Missing, unrelated and duplicate receipts cannot add another effect.",
  ],
};

export const dataRecoveryGuidance = [[REVIEW, guidance], [REQUIRED, guidance]];

function* bounded(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (count++ === MAX_MATCHES) return;
    yield match;
  }
}

function importTarget(snapshot, specifier, modules) {
  if (!/^\.{1,2}\/[a-z0-9_./-]+$/i.test(specifier)) return specifier;
  const target = posix.join(posix.dirname(snapshot.file), specifier);
  const files = SOURCE_SUFFIXES.map(suffix => target + suffix).filter(file => modules.has(file));
  return files.length === 1 ? files[0] : null;
}

function importsFor(snapshot, modules) {
  const bindings = new Map();
  for (const match of bounded(snapshot.code, IMPORT)) {
    const tail = snapshot.source.slice(match.index + match[0].length, match.index + match[0].length + 256);
    const specifier = /^\s*(['"])([^'"\r\n]+)\1/.exec(tail)?.[2];
    const file = specifier && importTarget(snapshot, specifier, modules);
    if (!file) continue;
    for (const part of match[1].split(",").slice(0, MAX_MATCHES)) {
      const name = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (!name) continue;
      const local = name[2] ?? name[1];
      bindings.set(local, bindings.has(local) ? null : { file, name: name[1] });
    }
  }
  return bindings;
}

function declarations(snapshot, pattern) {
  const members = new Map();
  for (const match of bounded(snapshot.code, pattern)) {
    const name = match[2];
    members.set(name, members.has(name) ? null : match);
  }
  return members;
}

function binding(modules, info, name, kind) {
  if (info[kind].has(name)) return { info, match: info[kind].get(name) };
  const ref = info.imports.get(name);
  const target = ref && modules.get(ref.file);
  const match = target?.[kind].get(ref?.name);
  return match?.[1] ? { info: target, match } : {};
}

function timerSentinel({ info, match }) {
  if (!match) return;
  const paren = match.index + match[0].length - 1;
  const { code } = info.snapshot;
  const block = callableBody(code, paren);
  if (!block || block.end - block.start > MAX_SCOPE) return;
  const promise = /^\s*([\w$]+)/.exec(code.slice(paren + 1, block.paramsEnd))?.[1];
  if (!promise) return;
  const body = code.slice(block.start, block.end - 1);
  const race = new RegExp("\\breturn\\s+(?:await\\s+)?Promise\\s*\\.\\s*race(?:<[^<>;]+>)?\\s*\\(\\s*\\[\\s*" + escape(promise) + "\\s*,");
  const continuation = new RegExp("(?<![\\w$.])" + escape(promise) + "\\s*\\.\\s*then\\s*\\(");
  if (!race.test(body) || continuation.test(body) || /\.\s*abort\s*\(/.test(body)) return;
  return TIMER.exec(body)?.[1];
}

function enclosingFunction(info, position) {
  return [...info.functions.values()].find(match => {
    if (!match || match.index >= position || position - match.index > MAX_SCOPE) return false;
    const block = callableBody(info.snapshot.code, match.index + match[0].length - 1);
    return block && position >= block.start && position < block.end;
  });
}

function shadowsName(info, owner, end, name) {
  if (!owner) return false;
  const open = owner.index + owner[0].length - 1;
  const close = matchingEnd(info.snapshot.code, open, end);
  if (close < 0) return true;
  const identifier = escape(name);
  const parameter = new RegExp("(?:^|,)\\s*" + identifier + "\\s*(?:[:?=,]|$)");
  const local = new RegExp("\\b(?:const|let|var|function|class)\\s+" + identifier + "(?![\\w$])");
  return parameter.test(info.snapshot.code.slice(open + 1, close - 1)) ||
    local.test(info.snapshot.code.slice(close, end));
}

function consumesBeforeTimeout(info, result, end, sentinel) {
  const condition = new RegExp("^\\s*;?\\s*if\\s*\\(\\s*" + escape(result) + "\\s*!==\\s*" + escape(sentinel) + "\\s*\\)\\s*\\{");
  return condition.test(info.snapshot.code.slice(end, end + 256));
}

function failedLoadBranch(snapshot, load) {
  const limit = Math.min(snapshot.code.length, load.index + MAX_SCOPE);
  const end = matchingEnd(snapshot.code, load.index + load[0].length - 1, limit);
  if (end < 0) return false;
  const subject = escape(load[1]);
  const boolean = new RegExp("^\\s*;?\\s*if\\s*\\(\\s*(?:!\\s*" + subject + "\\.ok|" + subject +
    "\\.ok\\s*(?:!==\\s*true|===\\s*false))\\s*\\)\\s*\\{").exec(snapshot.code.slice(end, limit));
  const status = new RegExp("^\\s*;?\\s*if\\s*\\(\\s*" + subject + "\\.status\\s*===").exec(snapshot.code.slice(end, limit));
  const literal = end + (status?.[0].length ?? 0);
  const failure = status && /^\s*(['"])(?:read_failed|failed|timeout|timed_out|unavailable|pending|unknown)\1\s*\)\s*\{/.exec(snapshot.source.slice(literal, limit));
  if (!boolean && !failure) return;
  const body = (boolean ? end + boolean[0].length : literal + failure[0].length) - 1;
  const close = matchingEnd(snapshot.code, body, limit);
  if (close > body) return { body, close };
}

function pendingDependency(snapshot, load) {
  const branch = failedLoadBranch(snapshot, load);
  if (!branch) return false;
  const { body, close } = branch;
  const code = snapshot.code.slice(body, close);
  const flag = /\b[\w$.]+\.[\w$]*(?:ready|verified|enabled)[\w$]*(?:\[[^\]]{1,100}\])?\s*=(?!=)\s*false\b/i;
  if (flag.test(code)) return true;
  const state = /(?:\]|\.(?:phase|status|state))\s*=(?!=)/g;
  return [...bounded(code, state)].some(match => /^\s*(['"])(?:unverified|unavailable|pending|loading)\1/.test(
    snapshot.source.slice(body + match.index + match[0].length, close)));
}

function hasRetryEvidence(info, load) {
  if (info.callbacks.some(block => load.index >= block.start && load.index < block.end)) return true;
  const before = info.snapshot.code.slice(Math.max(0, load.index - 2048), load.index);
  return /\b(?:setInterval|setTimeout)\s*\(/.test(before)
    || /\bDate\.now\s*\([^)]*\)[\s\S]*?\bfor\s*\(\s*const\s+[\w$]+\s+of\s+[\w$.\s]+\)/.test(before);
}

function pendingReadOwners(modules) {
  const owners = new Set();
  for (const info of modules.values()) {
    if (!info.server) continue;
    for (const load of bounded(info.snapshot.code, LOAD)) {
      const { match } = binding(modules, info, load[2], "functions");
      if (match && hasRetryEvidence(info, load) && pendingDependency(info.snapshot, load)) owners.add(match);
    }
  }
  return owners;
}

function inlineSentinel(code) {
  if (/\bnew\s+Promise\b/.test(code) && !/\.\s*abort\s*\(/.test(code)) return TIMER.exec(code)?.[1];
}

function consumesLateResult(code, read) {
  const open = read.index + read[0].length - 1;
  const end = matchingEnd(code, open, Math.min(code.length, open + MAX_SCOPE));
  return end < 0 || /^\s*\.\s*then\s*\(/.test(code.slice(end, end + 128));
}

function reportRead(modules, owners, info, read) {
  const [, result, helper, operation, receiver] = read;
  const owner = enclosingFunction(info, read.index);
  if (shadowsName(info, owner, read.index, receiver) || shadowsName(info, owner, read.index, helper ?? "Promise")) return;
  const client = binding(modules, info, receiver, "clients");
  const constructor = client.info?.imports.get(client.match?.[3]);
  if (constructor?.file !== "@randseed/server-sdk" || constructor.name !== "PlatformClient") return;
  if (consumesLateResult(info.snapshot.code, read)) return;
  const open = read.index + read[0].indexOf("(");
  const end = matchingEnd(info.snapshot.code, open, Math.min(info.snapshot.code.length, open + MAX_SCOPE));
  if (end < 0) return;
  const sentinel = helper ? timerSentinel(binding(modules, info, helper, "functions"))
    : inlineSentinel(info.snapshot.code.slice(open, end));
  if (!sentinel || !consumesBeforeTimeout(info, result, end, sentinel)) return;
  const required = Boolean(helper && owners.has(owner));
  return {
    snapshot: info.snapshot, index: read.index + read[0].indexOf(operation),
    code: required ? REQUIRED : REVIEW, advisory: !required,
    reason: "The caller can stop waiting before this Game Data read completes. This path shows no continuation that consumes a late result.",
    action: "Keep an owned, scoped read through late completion or cancel before replacing it. Verify bounded retries, current revisions, and a new guarded intent after recovery using a successful delayed read.",
  };
}

export function dataRecoveryCoverage(snapshots, { serverSource }) {
  const modules = new Map(snapshots.map(snapshot => [snapshot.file, { snapshot }]));
  for (const info of modules.values()) {
    info.server = serverSource(info.snapshot.file);
    info.imports = importsFor(info.snapshot, modules);
    info.functions = declarations(info.snapshot, FUNCTION);
    info.clients = declarations(info.snapshot, CLIENT);
    info.callbacks = info.server ? [...roomBodies(info.snapshot.code)] : [];
  }
  const owners = pendingReadOwners(modules);
  const findings = [];
  for (const info of modules.values()) {
    if (!info.server) continue;
    for (const read of bounded(info.snapshot.code, READ)) {
      const finding = reportRead(modules, owners, info, read);
      if (finding) findings.push(finding);
      if (findings.length === MAX_FINDINGS) return findings;
    }
  }
  return findings;
}
