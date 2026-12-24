import { matchingEnd } from "./quality-room-source.mjs";
import { sdkBindings } from "./quality-profile-source.mjs";

const CONSTRUCTORS = new Set(["RuntimeClient", "AgentGameBridge", "RoomClient"]);
const ARCHIVE_CALLS = new Set(["fetchPlayerMatchHistory", "fetchMatchReplay"]);
const ACCEPTED = new Set([...CONSTRUCTORS, ...ARCHIVE_CALLS]);
const CALL = /(?<![\w$.])(?:(new)\s+)?([\w$]+)(?:\s*\.\s*([\w$]+))?\s*\(/g;
const NAMES = /\b(const|let|var|class|function)\s+([\w$]+)(?:\s*:\s*[\w$.]+)?(\s*=(?!=|>))?/g;
const PARAMETERS = /\(([^()\r\n]{0,256})\)[ \t]*(?:=>[ \t]*)?\{/g;
const DIRECT_CHANNEL = /(?<![\w$.])(?:(?:globalThis\s*\.\s*)?window\s*(?:\?\.)?\s*(?:\.\s*__randseedRuntimeV1\b|\[\s*\]|\b__randseedRuntimeV1\b)|globalThis\s*\.\s*__randseedRuntimeV1\b)/g;
const DIRECT_META = /(?<![\w$.])(?:(?:globalThis\s*\.\s*)?window\s*\.\s*)?document\s*(?:\?\.|\.)\s*querySelector(?:All)?(?:\s*<[^<>;\r\n]{1,120}>)?\s*\(/g;
const META_SELECTOR = /^\s*(['"`])meta\s*\[\s*name\s*=\s*(?:\\?['"])?randseed-host-origin(?:\\?['"])?\s*\]\1\s*\)/i;
const LIMIT = 8_192;

function scopes(code) {
  const outer = { parent: null };
  const changes = [{ at: -1, scope: outer }];
  let scope = outer;
  for (let at = 0; at < code.length; at++) {
    if (code[at] === "{") scope = { parent: scope };
    else if (code[at] === "}") scope = scope.parent ?? outer;
    else continue;
    changes.push({ at, scope });
  }
  return at => {
    let low = 0;
    let high = changes.length;
    while (high - low > 1) {
      const middle = (high + low) >>> 1;
      if (changes[middle].at <= at) low = middle;
      else high = middle;
    }
    return changes[low].scope;
  };
}

function remember(map, scope, name, declaration) {
  if (!map.has(scope)) map.set(scope, new Map());
  const bucket = map.get(scope);
  bucket.set(name, bucket.has(name) ? null : declaration);
}

function declarations(code, scopeAt) {
  const values = new Map();
  for (const match of code.matchAll(NAMES)) {
    const [whole, kind, name, assigned] = match;
    const start = kind === "const" && assigned ? match.index + whole.length : null;
    remember(values, scopeAt(match.index), name, start);
  }
  for (const match of code.matchAll(PARAMETERS)) {
    const scope = scopeAt(match.index + match[0].length - 1);
    for (const part of match[1].split(",")) {
      const name = /^\s*([\w$]+)\s*(?:[:=?]|$)/.exec(part)?.[1];
      if (name) remember(values, scope, name, null);
    }
  }
  return values;
}

function expressionEnd(code, start) {
  const limit = Math.min(code.length, start + LIMIT);
  let content = false;
  for (let index = start; index < limit; index++) {
    const char = code[index];
    if (",;)}]".includes(char) || (content && /[\r\n]/.test(char))) return index;
    if (/\s/.test(char)) continue;
    content = true;
    if (!"([{".includes(char)) continue;
    const end = matchingEnd(code, index, limit);
    if (end < 0) return null;
    index = end - 1;
  }
  return limit === code.length ? limit : null;
}

function localResolver(snapshot) {
  const scopeAt = scopes(snapshot.code);
  const values = declarations(snapshot.code, scopeAt);
  function declaration(name, at) {
    let hops = 0;
    for (let scope = scopeAt(at); scope; scope = scope.parent) {
      if (++hops > 64) return null;
      const bucket = values.get(scope);
      if (bucket?.has(name)) return bucket.get(name);
    }
  }
  function resolve(span) {
    const binding = snapshot.code.slice(...span).trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(binding)) return span;
    const start = declaration(binding, span[0]);
    if (start == null || start >= span[0]) return span;
    const end = expressionEnd(snapshot.code, start);
    return end === null ? span : [start, end];
  }
  return { declaration, resolve };
}

function matchingSdk(names, namespaces, isConstructor, binding, member) {
  const symbol = member ? namespaces.has(binding) && member : names.get(binding);
  return (isConstructor ? CONSTRUCTORS : ARCHIVE_CALLS).has(symbol) ? symbol : undefined;
}

export function sdkOriginCalls(snapshot, resolver) {
  const { names, namespaces } = sdkBindings(snapshot, ACCEPTED);
  if (!names.size && !namespaces.size) return [];
  const calls = [];
  for (const { 0: full, 1: construct, 2: binding, 3: member, index } of snapshot.code.matchAll(CALL)) {
    const sdk = matchingSdk(names, namespaces, construct, binding, member);
    if (!sdk || resolver().declaration(binding, index) !== undefined) continue;
    const local = resolver();
    calls.push({
      sdk, index, args: index + full.length, resolve: local.resolve,
      unbound: (name, at) => local.declaration(name, at) === undefined,
    });
    if (calls.length >= 64) break;
  }
  return calls;
}

function directChannel({ source, code }, resolver) {
  const hits = [];
  for (const match of code.matchAll(DIRECT_CHANNEL)) {
    const root = /^globalThis/.test(match[0]) ? "globalThis" : "window";
    if (resolver().declaration(root, match.index) !== undefined) continue;
    if (match[0].includes("[") && !/\[\s*(['"])__randseedRuntimeV1\1\s*\]/.test(source.slice(match.index, match.index + match[0].length))) continue;
    hits.push(match.index);
  }
  return hits;
}

function directMeta({ source, code }, resolver) {
  const hits = [];
  for (const match of code.matchAll(DIRECT_META)) {
    if (resolver().declaration("document", match.index) !== undefined) continue;
    const start = match.index + match[0].length;
    if (META_SELECTOR.test(source.slice(start, start + 256))) hits.push(match.index);
  }
  return hits;
}

export function inspectOriginBindings(snapshot) {
  let local;
  const resolver = () => local ??= localResolver(snapshot);
  return {
    calls: sdkOriginCalls(snapshot, resolver),
    privateReads: snapshot.source.includes("randseed-host-origin") || snapshot.source.includes("__randseedRuntimeV1")
      ? [...new Set([...directMeta(snapshot, resolver), ...directChannel(snapshot, resolver)])] : [],
  };
}
