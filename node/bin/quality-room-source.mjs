const CALLBACK = /^[ \t]*(?:(?:export\s+)?(?:async\s+)?function\s+|async\s+)?(?:tick|onPlayerJoin)\s*(?::\s*(?:async\s+)?)?\(/gm;
const NESTED_FUNCTION = /\bfunction(?:\s+\w+)?\s*\(|=>\s*(?=\{)/g;
const WALL_CLOCK = /(?<![\w$.])(?:Date\s*\.\s*now|new\s+Date)\s*\(\s*\)/;
const AWAIT_IO = /\bawait\s+(?:(?:globalThis\s*\.\s*)?(fetch)|(?:[\w$]+\s*\.\s*){0,2}(?:data|gameData)\s*\.\s*(get|list|query|put|mutate))\b/g;
const MAX_SIGNATURE_CHARS = 2048;
const MAX_CANDIDATES = 128;

export function matchingEnd(code, start, limit = code.length) {
  const close = { "(": ")", "{": "}", "[": "]", "<": ">" }[code[start]];
  if (!close) return -1;
  let depth = 1;
  for (let index = start + 1; index < limit; index += 1) {
    if (code[index] === code[start]) depth += 1;
    // In a generic type, the greater-than sign of a function arrow does not close the type.
    if (code[index] !== close || (close === ">" && code[index - 1] === "=")) continue;
    if (--depth === 0) return index + 1;
  }
  return -1;
}

function skipSpace(code, start, limit) {
  while (start < limit && /\s/.test(code[start])) start += 1;
  return start;
}

function typeEnd(code, start, limit) {
  const typeStart = skipSpace(code, start, limit);
  let index = typeStart;
  while (index < limit) {
    const char = code[index];
    if (char === "{" && index !== typeStart) break;
    if ("<[{(".includes(char)) {
      index = matchingEnd(code, index, limit);
      if (index < 0) return -1;
      continue;
    }
    if (code.startsWith("=>", index) || !/[\w$.|&? \t\r\n]/.test(char)) break;
    index += 1;
  }
  return index > typeStart ? index : -1;
}

export function callableBody(code, openParen) {
  const limit = Math.min(code.length, openParen + MAX_SIGNATURE_CHARS);
  const paramsEnd = matchingEnd(code, openParen, limit);
  if (paramsEnd < 0) return null;
  let brace = skipSpace(code, paramsEnd, limit);
  if (code[brace] === ":") brace = typeEnd(code, brace + 1, limit);
  if (brace < 0 || brace >= limit) return null;
  if (code.startsWith("=>", brace)) brace = skipSpace(code, brace + 2, limit);
  if (code[brace] !== "{") return null;
  const end = matchingEnd(code, brace);
  return end < 0 ? null : { start: brace + 1, end, paramsEnd };
}

export function withoutNestedFunctions(code) {
  let result = "";
  let start = 0;
  let candidates = 0;
  for (const match of code.matchAll(NESTED_FUNCTION)) {
    if (++candidates > MAX_CANDIDATES) return result + " ".repeat(code.length - start);
    if (match.index < start) continue;
    const cursor = match.index + match[0].length;
    const brace = skipSpace(code, cursor, code.length);
    const end = match[0].endsWith("(") ? callableBody(code, cursor - 1)?.end : matchingEnd(code, brace);
    if (end === undefined || end < 0) continue;
    result += code.slice(start, match.index) + code.slice(match.index, end).replace(/[^\r\n]/g, " ");
    start = end;
  }
  return result + code.slice(start);
}

export function ioAt(code, cursor) {
  const end = skipSpace(code, cursor, Math.min(code.length, cursor + MAX_SIGNATURE_CHARS));
  if (code[end] === "(") return true;
  if (code[end] !== "<") return false;
  const type = matchingEnd(code, end, Math.min(code.length, end + MAX_SIGNATURE_CHARS));
  return type > 0 && code[skipSpace(code, type, Math.min(code.length, type + MAX_SIGNATURE_CHARS))] === "(";
}

export function* directIo(body) {
  for (const match of body.matchAll(AWAIT_IO)) {
    if (ioAt(body, match.index + match[0].length)) {
      yield { index: match.index, operation: match[1] ?? `game data ${match[2]}` };
    }
  }
}

export function* roomBodies(code) {
  const callback = new RegExp(CALLBACK);
  let candidates = 0;
  for (let match = callback.exec(code); match; match = callback.exec(code)) {
    if (++candidates > MAX_CANDIDATES) return;
    const openParen = callback.lastIndex - 1;
    const block = callableBody(code, openParen);
    if (!block) continue;
    const body = withoutNestedFunctions(code.slice(block.start, block.end - 1));
    callback.lastIndex = block.end;
    yield { ...block, openParen, body };
  }
}

export function scanRoom(code, emit, follow) {
  for (const block of roomBodies(code)) {
    const { start, body } = block;
    const wallClock = WALL_CLOCK.exec(body);
    if (wallClock) emit("SOURCE_ROOM_WALL_CLOCK", start + wallClock.index);
    for (const { index } of directIo(body)) emit("SOURCE_ROOM_AWAIT_IO", start + index);
    follow(block, (index, found) => emit("SOURCE_ROOM_AWAIT_IO", index, found));
  }
}
