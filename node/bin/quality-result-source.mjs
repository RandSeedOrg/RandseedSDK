import { posix } from "node:path";
import { callableBody, matchingEnd, roomBodies } from "./quality-room-source.mjs";

export const MAX_OUTCOME_CANDIDATES = 128;
const MAX_FINDINGS = 24;
const NAMED_IMPORT = /^import\s+\{([\w$ ,\r\n\t]+)\}\s*from\b/gm;
const RESULT_HANDOFF = /^\s*resultUnits\s*(?::\s*([\w$]+)\s*\(|(?=[,}]))/;
const CONDITIONAL_HANDOFF = /^\s*\.\.\.\s*\(\s*resultUnits\s*\?\s*\{\s*resultUnits\s*\}/;

export function* boundedMatches(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (++count > MAX_OUTCOME_CANDIDATES) return;
    yield match;
  }
}

export function exactSymbol(name) {
  return name.replace(/\$/g, "\\$");
}

export function* outcomeImports(snapshot) {
  for (const match of boundedMatches(snapshot.code, NAMED_IMPORT)) {
    const end = match.index + match[0].length;
    const specifier = /^[ \t]*(['"])([@\w./-]+)\1/.exec(snapshot.source.slice(end, end + 256))?.[2];
    if (!specifier) continue;
    for (const binding of match[1].split(",").slice(0, MAX_OUTCOME_CANDIDATES)) {
      const name = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(binding.trim());
      if (name) yield { specifier, imported: name[1], local: name[2] ?? name[1] };
    }
  }
}

export function relativeOutcomeModule(snapshot, specifier, modules) {
  if (!/^\.{1,2}\//.test(specifier)) return undefined;
  const target = posix.join(posix.dirname(snapshot.file), specifier);
  return modules.get(target) ?? modules.get(target.replace(/\.m?js$/, ".ts"))
    ?? modules.get(target + ".ts") ?? modules.get(target + ".js");
}

export function namedOutcomeBody(snapshot, name, exported = false) {
  const pattern = new RegExp(
    "^" + (exported ? "export\\s+" : "(?:export\\s+)?") + "(?:async\\s+)?function\\s+"
      + exactSymbol(name) + "\\s*\\(", "m",
  );
  const match = pattern.exec(snapshot.code);
  return match ? callableBody(snapshot.code, match.index + match[0].length - 1) : null;
}

function* resultProperties(code, open, end) {
  let atProperty = true;
  for (let index = open + 1; index < end - 1; index += 1) {
    if (atProperty) {
      const tail = code.slice(index, Math.min(end, index + 512));
      const handoff = RESULT_HANDOFF.exec(tail);
      if (handoff || CONDITIONAL_HANDOFF.test(tail)) yield handoff?.[1];
    }
    atProperty = code[index] === ",";
    if (!"([{".includes(code[index])) continue;
    const close = matchingEnd(code, index, end);
    if (close < 0) return;
    index = close - 1;
  }
}

function* resultBuilders(block) {
  for (const returned of boundedMatches(block, /\breturn\s*\{/g)) {
    const open = returned.index + returned[0].length - 1;
    const end = matchingEnd(block, open);
    if (end < 0) continue;
    for (const builder of resultProperties(block, open, end)) {
      if (builder) {
        yield builder;
        continue;
      }
      const assigned = /(?<![\w$.])resultUnits\s*=\s*([\w$]+)\s*\(/.exec(block);
      if (assigned) yield assigned[1];
    }
  }
}

function findResultBuilder(snapshot, name, modules) {
  const local = namedOutcomeBody(snapshot, name);
  if (local) return { snapshot, block: local };
  const binding = [...outcomeImports(snapshot)].find(item => item.local === name);
  const target = binding && relativeOutcomeModule(snapshot, binding.specifier, modules);
  const block = target && namedOutcomeBody(target, binding.imported, true);
  return block ? { snapshot: target, block } : undefined;
}

function emitsSyntheticKind(snapshot, body) {
  const code = snapshot.code.slice(body.start, body.end);
  for (const match of boundedMatches(code, /\breturn\s*\{/g)) {
    const open = match.index + match[0].length - 1;
    const end = matchingEnd(code, open);
    if (end < 0) continue;
    const value = code.slice(open, end);
    const marker = /\bkind\s*:/.exec(value);
    if (!marker || !/\bplayerId\s*:/.test(value)) continue;
    const literal = snapshot.source.slice(body.start + open + marker.index + marker[0].length, body.start + end);
    if (/^[ \t]*(['"])(?:bot|synthetic|npc)\1/.test(literal)) return true;
  }
  return false;
}

function hasSyntheticSeat(snapshot, modules) {
  for (const binding of outcomeImports(snapshot)) {
    const pattern = new RegExp("(?<![\\w$.])" + exactSymbol(binding.local) + "\\s*\\(");
    if (!pattern.test(snapshot.code)) continue;
    const target = relativeOutcomeModule(snapshot, binding.specifier, modules);
    const block = target && namedOutcomeBody(target, binding.imported, true);
    if (block && emitsSyntheticKind(target, block)) return true;
  }
  for (const declaration of boundedMatches(snapshot.code, /^(?:export\s+)?function\s+([\w$]+)\s*\(/gm)) {
    const pattern = new RegExp("(?<![\\w$.])" + exactSymbol(declaration[1]) + "\\s*\\(", "g");
    if ([...boundedMatches(snapshot.code, pattern)].length < 2) continue;
    const block = callableBody(snapshot.code, declaration.index + declaration[0].length - 1);
    if (block && emitsSyntheticKind(snapshot, block)) return true;
  }
  return false;
}

function filtersSeats(builder, match, seat, emittedAt) {
  const identity = seat + "\\s*\\.\\s*playerId";
  const admission = /(?:roster|allocated|assigned|allowed|human|eligible|verified|member)/i;
  const exits = "\\s*(?:\\{\\s*)?(?:return|continue)\\b";
  const membership = new RegExp("\\bif\\s*\\([^;{}]{0,128}?!\\s*([\\w$]+)\\s*\\.\\s*has\\s*\\(\\s*"
    + identity + "\\s*\\)[^;{}]{0,128}\\)" + exits, "g");
  const kind = new RegExp("\\bif\\s*\\(\\s*" + seat + "\\s*\\.\\s*kind\\s*(===|!==)\\s*\\)" + exits, "g");
  const boundary = builder.block.start + match.index;
  const tail = builder.snapshot.code.slice(boundary, emittedAt);
  if ([...boundedMatches(tail, membership)].some(check => admission.test(check[1]))) return true;
  for (const check of boundedMatches(tail, kind)) {
    const start = boundary + check.index;
    const text = builder.snapshot.source.slice(start, start + check[0].length);
    if (check[1] === "!==" && /!==\s*['"]human['"]/.test(text)) return true;
    if (check[1] === "===" && /===\s*['"](?:bot|synthetic|npc)['"]/.test(text)) return true;
  }
  return false;
}

function participantProjection(builder) {
  const body = builder.snapshot.code.slice(builder.block.start, builder.block.end);
  const unit = /\breturn\s*\[\s*\{(?:[^{}]{0,4096},)?\s*participants\s*[,}]/;
  if (!unit.test(body) || !/\b(?:unitType|definitionVersion)\s*:/.test(body)) return null;
  const projection = /\b(?:const|let)\s+([\w$]+)\s*=\s*[\w$]+\s*\.\s*seats\s*\[/g;
  for (const match of boundedMatches(body, projection)) {
    const seat = exactSymbol(match[1]);
    const playerId = new RegExp("\\bplayerId\\s*:\\s*" + seat + "\\s*\\.\\s*playerId\\b");
    const emitted = playerId.exec(body.slice(match.index));
    if (emitted && !filtersSeats(builder, match, seat, builder.block.start + match.index + emitted.index)) {
      return builder.block.start + match.index;
    }
  }
  return null;
}

export function resultCoverage(snapshots, { serverSource }) {
  const serverSnapshots = snapshots.filter(snapshot => serverSource(snapshot.file));
  const modules = new Map(serverSnapshots.map(snapshot => [snapshot.file, snapshot]));
  const findings = [];
  for (const snapshot of serverSnapshots) {
    for (const tick of roomBodies(snapshot.code)) {
      if (!/\btick\s*(?::\s*(?:async\s+)?)?$/.test(snapshot.code.slice(tick.openParen - 48, tick.openParen).trim())) continue;
      for (const name of new Set(resultBuilders(tick.body))) {
        const builder = findResultBuilder(snapshot, name, modules);
        const index = builder && participantProjection(builder);
        if (index == null || !hasSyntheticSeat(snapshot, modules)) continue;
        findings.push({
          snapshot: builder.snapshot,
          index,
          code: "SOURCE_ROOM_RESULT_ROSTER",
          reason: "An emitted Result Unit maps game-managed seats to participant identities, and the Room also constructs synthetic seats.",
          action: "Check that Result Unit participants come from the allocated Room roster. Keep bot outcomes in the Room terminal summary, and verify Archive receipt separately from asynchronous Game Data writes.",
          field: "resultUnits.participants",
        });
        if (findings.length >= MAX_FINDINGS) return findings;
        break;
      }
    }
  }
  return findings;
}
