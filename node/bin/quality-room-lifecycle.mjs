import { sdkConstructions } from "./quality-profile-source.mjs";
import { matchingEnd } from "./quality-room-source.mjs";

const CONNECTION = "SOURCE_ROOM_CONNECTION_REVIEW";
const ONLINE = "SOURCE_ROOM_ONLINE_REVIEW";
const MOCK = /(?:^|\/)(?:mock|mocks|__mocks__)(?:\/|\.)/i;
const MAX_EXPRESSION = 8_192;
const MAX_ROSTER_LOOKUPS = 32;
const ROSTER = /\b(?:const|let)\s+([\w$]+)\s*=\s*(?:[\w$]+\s*\??\.\s*onlinePlayers|[\w$]+\s*\.\s*getPlayers\s*\()/g;
const ON_STATUS = /\bonStatusChange\s*(?::\s*\(?\s*([\w$]+)\s*\)?\s*=>|\(\s*([\w$]+)\s*\))\s*\{/g;
const WARM_ACTION = "Choose the intended entry. For a shared automatic entry, call connect after authorization. For on-demand play, call it after the player's choice. Warm only prepares capacity. Verify successful Match and the first authoritative snapshot before enabling gameplay.";
const CLOSE_ACTION = "Verify the owner disconnects on exit or replacement, clears stale room data and locks input during disconnect and reconnect. Ignore callbacks from an outdated room or connection.";
const READY_ACTION = "Keep input locked until the current Room is ready and its first authorized snapshot has been accepted. Test both connection and snapshot event orders and repeat on reconnect.";
const ONLINE_ACTION = "Use the authorized connected Room roster for online rows and their count. Display the local player separately until the roster includes them. Treat unavailable roster evidence as unknown, and verify known empty and populated rosters after join, leave and reconnect.";

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function constructorReceiver(code, index, variable) {
  if (variable) return variable;
  const before = code.slice(Math.max(0, index - 128), index);
  return /\b(this\.[\w$]+)\s*=\s*$/.exec(before)?.[1];
}

function directCalls(code, receiver) {
  const reference = escape(receiver);
  const alias = new RegExp(`\\bconst\\s+([\\w$]+)\\s*=\\s*${reference}\\s*(?=[;\\r\\n])`).exec(code)?.[1];
  const receiverPattern = alias ? `(?:${reference}|${escape(alias)})` : reference;
  const call = new RegExp(`(?<![\\w$.])${receiverPattern}\\s*\\??\\.\\s*(warm|connect|disconnect)\\s*\\(`, "g");
  const found = new Map();
  for (const match of code.matchAll(call)) {
    if (!found.has(match[1])) found.set(match[1], match.index);
    if (found.size === 3) break;
  }
  return found;
}

function receiverEscapes(code, receiver) {
  const reference = escape(receiver);
  const transfer = new RegExp(`(?:\\breturn\\s+(?:\\{\\s*)?|[(,]\\s*)${reference}\\s*(?=[,);}\\r\\n]|$)`);
  const exported = new RegExp(`\\bexport\\s+(?:(?:default|const|let)\\s+|\\{\\s*)${reference}\\b`);
  return transfer.test(code) || exported.test(code);
}

function skipStatusTrivia(source, index) {
  const trivia = /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/y;
  trivia.lastIndex = index;
  while (trivia.test(source)) index = trivia.lastIndex;
  return index;
}

function hasConnectedLiteral(operand) {
  const literal = /(['"])connected\1/y;
  literal.lastIndex = skipStatusTrivia(operand, 0);
  return literal.test(operand) && skipStatusTrivia(operand, literal.lastIndex) === operand.length;
}

function prematureReady(snapshot, args) {
  const { code, source } = snapshot;
  const start = /^\s*\{/.exec(code.slice(args, args + 128));
  if (!start) return;
  const brace = args + start[0].length - 1;
  const end = matchingEnd(code, brace, Math.min(code.length, brace + MAX_EXPRESSION));
  if (end < 0) return;
  for (const callback of code.slice(brace + 1, end - 1).matchAll(ON_STATUS)) {
    const body = brace + 1 + callback.index + callback[0].length;
    const close = matchingEnd(code, body - 1, end);
    if (close < 0) continue;
    const status = escape(callback[1] ?? callback[2]);
    const pattern = new RegExp(`\\bif\\s*\\(\\s*${status}\\s*===(\\s*)\\)\\s*\\{?\\s*(?:this\\.)?set(?:Ready|CanAct|InputEnabled)\\s*\\(\\s*true\\s*\\)`, "dg");
    for (const ready of code.slice(body, close).matchAll(pattern)) {
      const [start, end] = ready.indices[1];
      if (hasConnectedLiteral(source.slice(body + start, body + end))) return body + ready.index;
    }
  }
}

function* lifecycleFindings(snapshot, construction) {
  const { code } = snapshot;
  const ready = prematureReady(snapshot, construction.args);
  if (ready !== undefined) {
    yield { index: ready, reason: "This Room status callback appears to enable input on connected status alone.", action: READY_ACTION };
  }
  const receiver = constructorReceiver(code, construction.index, construction.variable);
  if (!receiver || receiverEscapes(code, receiver)) return;
  const calls = directCalls(code, receiver);
  if (calls.has("warm") && !calls.has("connect")) {
    yield { index: calls.get("warm"), reason: "This RoomClient is warmed without a directly visible connect call. Verify the entry flow if a wrapper owns it.", action: WARM_ACTION };
  } else if (calls.has("connect") && !calls.has("disconnect")) {
    yield { index: calls.get("connect"), reason: "This RoomClient connects without a directly visible disconnect in the same source. Verify cleanup at its owner.", action: CLOSE_ACTION };
  } else if (construction.variable && !calls.size) {
    yield { index: construction.index, reason: "This locally bound RoomClient has no directly visible warm or connect call. Verify where the game enters the Room.", action: WARM_ACTION };
  }
}

function onlineFallback(code, roster) {
  const find = new RegExp(`\\b(?:const|let)\\s+([\\w$]+)\\s*=\\s*${escape(roster[1])}\\s*\\.\\s*find\\s*\\(`);
  const start = roster.index + roster[0].length;
  const limit = Math.min(code.length, start + MAX_EXPRESSION);
  const member = find.exec(code.slice(start, limit));
  if (!member) return;
  const index = start + member.index;
  const end = matchingEnd(code, index + member[0].length - 1, limit);
  if (end < 0) return;
  const fallback = /^\s*\?\?\s*(?:\(\s*[\w$.]+\s*\?\s*)?\{/.exec(code.slice(end, limit));
  if (!fallback) return;
  const object = end + fallback[0].length - 1;
  const objectEnd = matchingEnd(code, object, limit);
  if (objectEnd < 0 || !/\bplayerId\s*:\s*[\w$]+\s*\??\.\s*playerId\b/.test(code.slice(object, objectEnd))) return;
  const included = new RegExp(`\\[\\s*${escape(member[1])}\\s*,\\s*\\.\\.\\.`);
  if (included.test(code.slice(objectEnd, limit))) return index;
}

export function* roomLifecycleReview(snapshots) {
  let hasRoom = false;
  for (const snapshot of snapshots) {
    for (const construction of sdkConstructions(snapshot)) {
      if (construction.sdk !== "RoomClient") continue;
      hasRoom = true;
      for (const finding of lifecycleFindings(snapshot, construction)) yield { ...finding, snapshot, code: CONNECTION };
    }
  }
  if (!hasRoom) return;
  for (const snapshot of snapshots) {
    if (MOCK.test(snapshot.file)) continue;
    let examined = 0;
    for (const roster of snapshot.code.matchAll(ROSTER)) {
      if (examined++ === MAX_ROSTER_LOOKUPS) break;
      const index = onlineFallback(snapshot.code, roster);
      if (index === undefined) continue;
      yield { snapshot, index, code: ONLINE,
        reason: "This source adds a player profile fallback to a Room online list when that player is absent from the roster.",
        action: ONLINE_ACTION };
      break;
    }
  }
}
