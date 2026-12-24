const MAX_BINDINGS = 64;
const SDK = /^\s*(['"])@randseed\/game-sdk\1/;
const IMPORT = /^[ \t]*import\s+(?:\{([\w$ ,\r\n\t]+)\}|\*\s+as\s+([\w$]+))\s*from\b/gm;
const CONSTRUCT = /(?:\b(?:const|let|var)\s+([\w$]+)\s*=\s*)?\bnew\s+([\w$]+)(?:\s*\.\s*([\w$]+))?\s*\(/g;
const REQUEST = /(?<![\w$.])([\w$]+)\s*\.\s*request\s*\(/g;
const LEGACY_METHOD = /^\s*(['"])player\.getProfile\1\s*(?=[,)])/;
const LOCAL_BINDING = /\b(?:const|let|var|class|function)\s+([\w$]+)\b/g;
const PARAMETERS = /\(([^()\r\n]{0,256})\)[ \t]*(?:(?:=>)|\{)/g;
const MOCK = /(?:^|\/)(?:mock|mocks|__mocks__)(?:\/|\.)/i;
const ROSTER = /\.\s*getPlayers\s*\(|\bonPlayersChanged\s*[:(]|\bsnapshot\s*\??\.\s*players\b/;
const CONTEXT = /\b(?:RoomPlayer|roomPlayers|roomRoster|roster)\b|\ballocation\s*\??\.\s*playerId\b/;
const PROFILE_SIGNALS = [
  ["room roster", ROSTER],
  ["own room identity", /\ballocation\s*\??\.\s*playerId\b/],
  ["optional displayName", /\.\s*displayName\b/],
  ["optional avatarUrl", /\.\s*avatarUrl\b/],
  ["roster refresh handling", /\bonPlayersChanged\s*[:(]|\bonSnapshot\s*[:(]/],
];

function* boundedMatches(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (count++ === MAX_BINDINGS) return;
    yield match;
  }
}

const PROFILE_CLIENTS = new Set(["RoomClient", "RuntimeClient"]);

export function sdkBindings({ code, source }, accepted = PROFILE_CLIENTS) {
  const names = new Map();
  const namespaces = new Set();
  for (const match of boundedMatches(code, IMPORT)) {
    const end = match.index + match[0].length;
    if (!SDK.test(source.slice(end, end + 96))) continue;
    if (match[2]) namespaces.add(match[2]);
    for (const part of match[1]?.split(",").slice(0, MAX_BINDINGS) ?? []) {
      const binding = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (binding && accepted.has(binding[1])) names.set(binding[2] ?? binding[1], binding[1]);
    }
  }
  return { names, namespaces };
}

function shadowedBindings(code) {
  const names = new Map();
  const note = name => names.set(name, (names.get(name) ?? 0) + 1);
  for (const [, name] of boundedMatches(code, LOCAL_BINDING)) note(name);
  for (const [, params] of boundedMatches(code, PARAMETERS)) {
    for (const param of params.split(",").slice(0, MAX_BINDINGS)) {
      const name = /^\s*([\w$]+)\s*(?=$|[:?=])/.exec(param)?.[1];
      if (name) note(name);
    }
  }
  return names;
}

export function* sdkConstructions(snapshot) {
  if (MOCK.test(snapshot.file)) return;
  const { code } = snapshot;
  const { names, namespaces } = sdkBindings(snapshot);
  if (!names.size && !namespaces.size) return;
  const shadowed = shadowedBindings(code);
  for (const match of boundedMatches(code, CONSTRUCT)) {
    const [, variable, binding, member] = match;
    if (shadowed.has(binding)) continue;
    const sdk = member ? namespaces.has(binding) && member : names.get(binding);
    if (sdk === "RoomClient" || sdk === "RuntimeClient") {
      yield { sdk, index: match.index, args: match.index + match[0].length,
        variable: shadowed.get(variable) === 1 ? variable : undefined };
    }
  }
}

function sdkUses(snapshot) {
  let room;
  const runtimes = new Map();
  for (const { sdk, index, variable } of sdkConstructions(snapshot)) {
    if (sdk === "RoomClient") room ??= index;
    if (sdk === "RuntimeClient" && variable) runtimes.set(variable, index);
  }
  return { room, retired: retiredRequest(snapshot, runtimes) };
}

function retiredRequest({ code, source }, runtimes) {
  if (!runtimes.size) return;
  for (const match of boundedMatches(code, REQUEST)) {
    const declaration = runtimes.get(match[1]);
    if (declaration === undefined || match.index <= declaration) continue;
    const end = match.index + match[0].length;
    if (LEGACY_METHOD.test(source.slice(end, end + 80))) return match.index;
  }
}

export function roomProfileReview(snapshots) {
  let room;
  let legacy;
  const observed = new Set();
  for (const snapshot of snapshots) {
    if (MOCK.test(snapshot.file)) continue;
    const { code } = snapshot;
    const { room: constructor, retired } = sdkUses(snapshot);
    if (constructor !== undefined) room ??= { snapshot, index: constructor };
    if (retired !== undefined) legacy ??= { snapshot, index: retired };
    if (constructor === undefined && !ROSTER.test(code) && !CONTEXT.test(code)) continue;
    for (const [label, signal] of PROFILE_SIGNALS) {
      if (signal.test(code)) observed.add(label);
    }
  }
  const missing = PROFILE_SIGNALS.map(([label]) => label).filter(label => !observed.has(label));
  const results = [];
  if (room && missing.length) {
    results.push({
      ...room,
      reason: `The bounded scan found an official RoomClient but no clear source cues for ${missing.join(", ")}. Optional profile fields may be absent.`,
      action: "Use allocation.playerId for the local seat and read RoomPlayer displayName and avatarUrl from the roster when available. Refresh from player changes or snapshots. Verify safe signed-in and guest fallbacks and rendering in authorized Preview; source alone cannot prove them.",
    });
  }
  if (legacy) {
    results.push({
      ...legacy,
      reason: "An official RuntimeClient requests the removed player.getProfile method.",
      action: "Remove the retired request. The player host does not expose a pre-Room profile API. Use a game-owned display setting or a neutral fallback before any Room roster is available.",
    });
  }
  return results;
}
