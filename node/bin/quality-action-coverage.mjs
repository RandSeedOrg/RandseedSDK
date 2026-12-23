import { posix } from "node:path";
import { sdkConstructions } from "./quality-profile-source.mjs";
import { callableBody, matchingEnd, withoutNestedFunctions } from "./quality-room-source.mjs";

const LIMIT = 64;
const MAX_BRANCH = 4096;
const MAX_CALLABLE = 8192;
const MAX_FINDINGS = 12;
const LITERAL = /^\s*(['"])([a-z0-9_]{1,64})\1(?=\s*[,)};])/;
const escape = name => name.replace(/[.$]/g, "\\$&");

function* matches(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (count++ === LIMIT) return;
    yield match;
  }
}

function localTypes({ code, source, file }) {
  const types = new Map();
  for (const match of matches(code, /^\s*import[ \t]+(?:type\s+)?\{([\w$ ,\r\n]+)\}\s*from\b/gm)) {
    const end = match.index + match[0].length;
    const path = /^\s*(['"])(\.{1,2}\/[\w./-]{1,160})\1/.exec(source.slice(end, end + 200))?.[2];
    if (!path) continue;
    const module = posix.join(posix.dirname(file), path).replace(/\.[cm]?[jt]sx?$/, "");
    for (const part of match[1].split(",").slice(0, LIMIT)) {
      const binding = /^(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (binding) types.set(binding[2] ?? binding[1], module + ":" + binding[1]);
    }
  }
  return types;
}

function receiver({ code }, { index, variable }) {
  const prefix = code.slice(Math.max(0, index - 384), index);
  return variable ?? /\b(this\.[\w$]+)\s*=\s*(?:[\w$.]+\s*\?[^;]{0,256}:\s*)?$/.exec(prefix)?.[1];
}

function calls(code, name) {
  return matches(code, new RegExp("(?<![\\w$.])" + escape(name) + "\\s*\\(", "g"));
}

function literalArgument(snapshot, match, position) {
  const start = match.index + match[0].length;
  const args = snapshot.code.slice(start, start + MAX_BRANCH);
  const prefix = position === 0 ? /^\s*\{\s*type\s*:/ : /^[^(){},;]{1,128},\s*\{\s*type\s*:/;
  const key = prefix.exec(args);
  return key && LITERAL.exec(snapshot.source.slice(start + key[0].length, start + key[0].length + 100))?.[2];
}

function* callables(code, pattern) {
  for (const match of matches(code, pattern)) {
    const open = match.index + match[0].length - 1;
    const block = callableBody(code, open);
    if (!block || block.end - block.start > MAX_CALLABLE) continue;
    const params = [...code.slice(open + 1, block.paramsEnd - 1)
      .matchAll(/(?:^|,)\s*([\w$]+)(?:\s*:\s*([\w$]+)\b|(?=\s*(?:,|$)))/g)].slice(0, 8);
    yield { ...block, params, body: withoutNestedFunctions(code.slice(block.start, block.end - 1)) };
  }
}

function typedTransportArgs(snapshot, send, types, admitted) {
  for (const { body, params } of callables(snapshot.code, /^[ \t]*(?:(?:private|public|protected|async)\s+)*[\w$]+\s*\(/gm)) {
    for (const [, param, annotation] of params) {
      if (!types.has(annotation)) continue;
      const name = escape(param);
      const serialized = new RegExp("\\bconst\\s+([\\w$]+)\\s*=\\s*(?:this\\.)?[\\w$]+\\(\\s*" + name + "\\s*[,)]").exec(body)?.[1];
      const payload = serialized ? name + "|" + escape(serialized) : name;
      const forward = new RegExp("(?<![\\w$.])" + escape(send) + "\\s*\\(\\s*(?:" + payload + ")\\s*[,)]");
      if (forward.test(body)) admitted.add(types.get(annotation));
    }
  }
}

function* directActions(snapshot, types, admitted) {
  for (const construction of sdkConstructions(snapshot)) {
    if (construction.sdk !== "RoomClient") continue;
    const client = receiver(snapshot, construction);
    if (!client) continue;
    const send = client + ".sendAction";
    typedTransportArgs(snapshot, send, types, admitted);
    for (const match of calls(snapshot.code, send)) {
      if (match.index < construction.index) continue;
      const name = literalArgument(snapshot, match, 0);
      if (name) yield { snapshot, name, index: match.index };
    }
  }
}

function* wrappedActions(snapshot, types, admitted) {
  const signatures = /\b([\w$]+)\s*:\s*\(([^()]{1,180})\)\s*=>/g;
  for (const [, callback, params] of matches(snapshot.code, signatures)) {
    const paramTypes = params.split(",").slice(0, 2).map(param =>
      types.get(/^\s*[\w$]+\s*:\s*([\w$]+)\s*$/.exec(param)?.[1]));
    const position = paramTypes.findIndex(type => admitted.has(type));
    if (position < 0) continue;
    const type = paramTypes[position];
    for (const match of calls(snapshot.code, callback)) {
      const name = literalArgument(snapshot, match, position);
      if (name) yield { snapshot, name, type, index: match.index };
    }
  }
}

function* reducerActions(snapshot, types) {
  const declarations = /^(?:(?:export|async)\s+)*function\s+[\w$]+\s*\(/gm;
  for (const { body, params, start } of callables(snapshot.code, declarations)) {
    const state = params[0]?.[1];
    if (!state) continue;
    const assign = new RegExp("\\b" + escape(state) + "\\.[\\w$.]+\\s*=(?!=|>)");
    for (const [, param, annotation] of params.slice(1)) {
      const typeField = escape(param) + "\\.type";
      const alias = new RegExp("\\bconst\\s+([\\w$]+)\\s*=\\s*" + typeField + "\\b").exec(body)?.[1];
      const selector = alias ? typeField + "|" + escape(alias) : typeField;
      const branch = new RegExp("\\bif\\s*\\(\\s*(?:" + selector + ")\\s*===\\s*\\)\\s*\\{", "g");
      for (const match of matches(body, branch)) {
        const condition = match.index + match[0].indexOf("===") + start + 3;
        const name = LITERAL.exec(snapshot.source.slice(condition, condition + 100))?.[2];
        const open = match.index + match[0].length - 1;
        const end = matchingEnd(body, open, Math.min(body.length, open + MAX_BRANCH));
        if (name && end > open && assign.test(body.slice(open, end))) yield { name, type: types.get(annotation) };
      }
    }
  }
}

function finding({ snapshot, name, index }) {
  return {
    snapshot, index, field: name, code: "SOURCE_ROOM_ACTION_COVERAGE",
    reason: "A browser Room action also changes authoritative game state and is absent from the declared gameplay profile.",
    action: "Classify this intent in the shared gameplay profile. For state-based behavior, send the declared action and an authoritative state guard, then validate the guard before effects. For intentional strict real-time behavior, declare that mode and preserve strict tick handling. Exercise the real send and game reducer in the clock scenario. Verify stale or rejected requests have no effects and accepted requests produce a matching authoritative receipt.",
  };
}

export function actionCoverage(snapshots, { gameplay, serverSource }) {
  if (!gameplay || gameplay.gameplayMode === "real-time") return [];
  const declared = new Set(gameplay.gameplayMode === "hybrid"
    ? [...gameplay.actions["state-based"], ...gameplay.actions["real-time"]]
    : gameplay.actions);
  const entries = snapshots.map(snapshot => ({ snapshot, types: localTypes(snapshot) }));
  const admitted = new Set();
  const server = new Map();
  for (const { snapshot, types } of entries) {
    if (!serverSource(snapshot.file)) continue;
    for (const { name, type } of reducerActions(snapshot, types)) {
      const scopes = server.get(name) ?? new Set();
      scopes.add(type);
      server.set(name, scopes);
    }
  }
  const browser = entries.filter(({ snapshot }) => !serverSource(snapshot.file));
  const direct = browser.flatMap(({ snapshot, types }) => [...directActions(snapshot, types, admitted)]);
  const wrapped = browser.flatMap(({ snapshot, types }) => [...wrappedActions(snapshot, types, admitted)]);
  const seen = new Set();
  return [...direct, ...wrapped].filter(({ snapshot, name, index, type }) => {
    const key = snapshot.file + ":" + index;
    if (seen.has(key) || declared.has(name) || !server.get(name)?.size) return false;
    if (type && !server.get(name).has(type)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_FINDINGS).map(finding);
}
