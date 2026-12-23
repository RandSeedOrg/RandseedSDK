import { posix } from "node:path";
import { callableBody, matchingEnd } from "./quality-room-source.mjs";

const REVIEW = "SOURCE_ROOM_DATA_RECOVERY_REVIEW";
const REQUIRED = "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED";
const MAX_MATCHES = 64;
const MAX_SCOPE = 8192;
const SOURCE_SUFFIXES = ["", ".ts", ".js", ".mts", ".mjs", ".cts", ".cjs"];
const IMPORT = /^import\s*\{([\w$,\s]+)\}\s*from\b/gm;
const FUNCTION = /^(export\s+)?(?:async\s+)?function\s+([\w$]+)\s*(?:<[^\r\n<>]{1,100}>)?\s*\(/gm;
const CLIENT = /^(export\s+)?const\s+([\w$]+)\s*=\s*new\s+([\w$]+)\s*\(/gm;
const READ = /\b(?:const|let)\s+([\w$]+)\s*=\s*await\s+([\w$]+)\s*\(\s*(([\w$]+)\s*\.\s*data\s*\.\s*get)\s*(?:<[^;<>\r\n]{1,160}>)?\s*\(/g;
const LOAD = /\bconst\s+([\w$]+)\s*=\s*await\s+([\w$]+)\s*\(/g;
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
  if (!race.test(body) || /\.\s*abort\s*\(/.test(body)) return;
  return /\bsetTimeout\s*\(\s*\(\s*\)\s*=>\s*[\w$]+\s*\(\s*([\w$]+)\s*\)/.exec(body)?.[1];
}

function enclosingFunction(info, position) {
  return [...info.functions.values()].find(match => {
    if (!match || match.index >= position || position - match.index > MAX_SCOPE) return false;
    const block = callableBody(info.snapshot.code, match.index + match[0].length - 1);
    return block && position >= block.start && position < block.end;
  });
}

function consumesBeforeTimeout(info, result, end, sentinel) {
  const condition = new RegExp("^\\s*;?\\s*if\\s*\\(\\s*" + escape(result) + "\\s*!==\\s*" + escape(sentinel) + "\\s*\\)\\s*\\{");
  return condition.test(info.snapshot.code.slice(end, end + 256));
}

function pendingDependency(snapshot, load) {
  const limit = Math.min(snapshot.code.length, load.index + MAX_SCOPE);
  const end = matchingEnd(snapshot.code, load.index + load[0].length - 1, limit);
  if (end < 0) return false;
  const branch = new RegExp("^\\s*;?\\s*if\\s*\\(\\s*" + escape(load[1]) + "\\.status\\s*===");
  const found = branch.exec(snapshot.code.slice(end, limit));
  if (!found) return false;
  const literal = end + found[0].length;
  const failure = /^\s*(['"])read_failed\1\s*\)\s*\{/.exec(snapshot.source.slice(literal, limit));
  if (!failure) return false;
  const body = literal + failure[0].length - 1;
  const close = matchingEnd(snapshot.code, body, limit);
  if (close < 0) return false;
  return [...bounded(snapshot.code.slice(body, close), /\]\s*=(?!=)/g)].some(match =>
    /^\s*(['"])unverified\1/.test(snapshot.source.slice(body + match.index + match[0].length, close)));
}

function retriedDependency(modules, origin, owner) {
  if (!owner) return false;
  for (const info of modules.values()) {
    if (!info.server) continue;
    for (const load of bounded(info.snapshot.code, LOAD)) {
      const target = binding(modules, info, load[2], "functions");
      if (target.info !== origin || target.match !== owner) continue;
      const before = Math.max(0, load.index - 2048);
      const retryLoop = /\bDate\.now\s*\([^)]*\)[\s\S]*?\bfor\s*\(\s*const\s+[\w$]+\s+of\s+[\w$.\s]+\)/.test(info.snapshot.code.slice(before, load.index));
      if (retryLoop && pendingDependency(info.snapshot, load)) return true;
    }
  }
  return false;
}

function reportRead(modules, info, read) {
  const [, result, helper, operation, receiver] = read;
  const client = binding(modules, info, receiver, "clients");
  const constructor = client.info?.imports.get(client.match?.[3]);
  if (constructor?.file !== "@randseed/server-sdk" || constructor.name !== "PlatformClient") return;
  const sentinel = timerSentinel(binding(modules, info, helper, "functions"));
  if (!sentinel) return;
  const open = read.index + read[0].indexOf("(");
  const end = matchingEnd(info.snapshot.code, open, Math.min(info.snapshot.code.length, open + MAX_SCOPE));
  if (end < 0 || !consumesBeforeTimeout(info, result, end, sentinel)) return;
  const required = retriedDependency(modules, info, enclosingFunction(info, read.index));
  return {
    snapshot: info.snapshot, index: read.index + read[0].indexOf(operation),
    code: required ? REQUIRED : REVIEW, advisory: !required,
    reason: "The caller can stop waiting before this Game Data read completes. This path only consumes the result within the callback's wait budget.",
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
  }
  const findings = [];
  for (const info of modules.values()) {
    if (!info.server) continue;
    for (const read of bounded(info.snapshot.code, READ)) {
      const finding = reportRead(modules, info, read);
      if (finding) findings.push(finding);
    }
  }
  return findings;
}
