import { matchingEnd } from "./quality-room-source.mjs";
import { splitFields } from "./quality-shell-origin.mjs";

const CLIENT_IMPORT = /\bimport\s+(?:type\s+)?\{([\w$ ,\t\r\n]+)\}\s*from\b/g;
const NAMESPACE_IMPORT = /\bimport\s+\*\s+as\s+([\w$]+)\s*from\b/g;
const SDK_SPECIFIER = /^\s*(['"])@randseed\/server-sdk\1/;
const CLIENT_BINDING = /\b([A-Za-z_$][\w$]*)\s*(?::\s*|=\s*new\s+)([\w$]+)(?:\s*\.\s*([\w$]+))?/g;
const JS_CALL = /(?<![\w$.])(?:([\w$]+)\s*\.\s*)?([\w$]+)\s*(?:\?\.|\.)\s*purchase\s*\(/g;
const NEW_CLIENT = /\bnew\s+([\w$]+)(?:\s*\.\s*([\w$]+))?\s*\(/g;
const PURCHASE_FIELDS = new Set(["requestId", "playerId", "itemId", "name", "currency", "amountAtomic"]);
const EXPRESSION_LIMIT = 8_192;
const RUST_IMPORT = /\buse\s+randseed_game_sdk\s*::[\w\s:{},]*\bPlatformClient\b(?:\s+as\s+([a-zA-Z_]\w*))?[^;]*;/;
const RUST_CLIENT = /\b([a-zA-Z_]\w*)\s*(?::\s*(?:&\s*(?:mut\s+)?)?([a-zA-Z_]\w*)\b|=\s*([a-zA-Z_]\w*)\s*::\s*(?:new|default)\s*\()/g;
const RUST_CALL = /(?<![\w.])([a-zA-Z_]\w*)\s*\.\s*purchase\s*\(/g;
const STATIC_RUST_CALL = /\b(?:randseed_game_sdk\s*::\s*)?(?:platform\s*::\s*)?PlatformClient\s*::\s*purchase\s*\(/;
const OUTSIDE_PRODUCT = /(?:^|\/)(?:__mocks__|mocks?|examples?|samples?|benches)(?:\/|\.)/i;
const SIGNAL_LIMIT = 64;

function* matches(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (count++ === SIGNAL_LIMIT) return;
    yield match;
  }
}

function officialImport(snapshot, match) {
  const end = match.index + match[0].length;
  return SDK_SPECIFIER.test(snapshot.source.slice(end, end + 100));
}

function nodeNames(snapshot) {
  const names = new Set();
  const namespaces = new Set();
  for (const match of matches(snapshot.code, CLIENT_IMPORT)) {
    if (!officialImport(snapshot, match)) continue;
    for (const part of match[1].split(",").slice(0, SIGNAL_LIMIT)) {
      const binding = /^(?:type\s+)?PlatformClient(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (binding) names.add(binding[1] ?? "PlatformClient");
    }
  }
  for (const match of matches(snapshot.code, NAMESPACE_IMPORT)) {
    if (officialImport(snapshot, match)) namespaces.add(match[1]);
  }
  return { names, namespaces };
}

function isClient({ names, namespaces }, binding, member) {
  return member ? namespaces.has(binding) && member === "PlatformClient" : names.has(binding);
}

function inlineClientPurchase(code, imports) {
  for (const match of matches(code, NEW_CLIENT)) {
    if (!isClient(imports, match[1], match[2])) continue;
    const open = match.index + match[0].length - 1;
    const end = matchingEnd(code, open, Math.min(code.length, open + EXPRESSION_LIMIT));
    if (end >= 0 && /^\s*\.\s*purchase\s*\(/.test(code.slice(end, end + 256))) return match.index;
  }
}

function hasExactRequest(code, args) {
  const object = /^\s*\{/.exec(code.slice(args, args + 256));
  if (!object) return false;
  const fields = splitFields(code, args + object[0].length, "}");
  if (!fields) return false;
  const names = fields.flatMap(([start, end]) => {
    const field = code.slice(start, end).trim();
    return field ? [/^([\w$]+)\s*(?::|$)/.exec(field)?.[1]] : [];
  });
  return names.length === PURCHASE_FIELDS.size && new Set(names).size === names.length
    && names.every(name => PURCHASE_FIELDS.has(name));
}

function nodePurchase(snapshot) {
  const imports = nodeNames(snapshot);
  const receivers = new Set();
  for (const [, receiver, binding, member] of matches(snapshot.code, CLIENT_BINDING)) {
    if (isClient(imports, binding, member)) receivers.add(receiver);
  }
  for (const call of matches(snapshot.code, JS_CALL)) {
    const [, owner, receiver] = call;
    if ((!owner || owner === "this") && receivers.has(receiver)) return call.index;
    if (receiver === "platform" && hasExactRequest(snapshot.code, call.index + call[0].length)) return call.index;
  }
  return inlineClientPurchase(snapshot.code, imports);
}

function rustPurchase(code) {
  const imported = RUST_IMPORT.exec(code);
  if (!imported && !/\brandseed_game_sdk\s*::\s*PlatformClient\s*::\s*purchase/.test(code)) return;
  const staticCall = STATIC_RUST_CALL.exec(code);
  if (staticCall) return staticCall.index;
  const names = new Set(["PlatformClient", imported?.[1]]);
  const receivers = new Set(Array.from(matches(code, RUST_CLIENT)).filter(match => names.has(match[2] ?? match[3]))
    .map(match => match[1]));
  for (const call of matches(code, RUST_CALL)) {
    if (receivers.has(call[1])) return call.index;
  }
}

export function paymentSourceSites(snapshots) {
  const sites = [];
  for (const snapshot of snapshots) {
    if (OUTSIDE_PRODUCT.test(snapshot.file)) continue;
    const index = snapshot.file.endsWith(".rs") ? rustPurchase(snapshot.code) : nodePurchase(snapshot);
    if (index !== undefined) sites.push({ snapshot, index });
  }
  return sites;
}

export function inspectPaymentCoverage(sites, quality, report, lineAt) {
  if (!sites.length || quality?.scenarios?.includes("payments") || quality?.capabilities?.includes("purchases")) return;
  const { snapshot, index } = sites[0];
  const file = snapshot.file;
  const line = lineAt(snapshot.source, index);
  const code = "PAYMENT_EVIDENCE_REQUIRED";
  const reason = "Recognized production Server SDK purchase code has no selected payments evidence.";
  const action = "Select purchases and the payments scenario. Bind the production purchase and fulfillment handlers to the offline payment adapter, then rerun full preflight.";
  (report.checks ??= []).push({ stage: "config", status: "UNVERIFIED", code, file, line, message: `${file}:${line} ${reason}` });
  report.fixes.push({ kind: "warning", code, file, line, reason, action });
}
