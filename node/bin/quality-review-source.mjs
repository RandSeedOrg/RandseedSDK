import { callableBody, matchingEnd, roomBodies, withoutNestedFunctions } from "./quality-room-source.mjs";

const MAX_CANDIDATES = 128;
const IMPORT = /^import\s*\{([\w$ ,\r\n\t]+)\}\s*from\b/gm;
const ROOM_CONSTRUCTOR = /\bnew\s+([\w$]+)\s*\(\s*\{/g;
const CLOCK_FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+[\w$]+\s*\(/gm;
const CLOCK_SAMPLE = /\b([\w$]+)\s*\.\s*serverTimeMs\s*!?\s*-/;
const ELAPSED_SAMPLE = /\b([\w$]+)\s*\.\s*elapsedSeconds\s*-/g;
const SETTLEMENT_SCHEDULE = /\b[\w$]+\s*\.\s*(?:schedule|enqueue)\w*Settlement\s*\(/;

function* candidates(code, pattern) {
  let count = 0;
  for (const match of code.matchAll(pattern)) {
    if (++count > MAX_CANDIDATES) return;
    yield match;
  }
}

function roomClientNames(code, source) {
  const names = new Set();
  for (const match of candidates(code, IMPORT)) {
    const end = match.index + match[0].length;
    if (!/^\s*(['"])@randseed\/game-sdk\1/.test(source.slice(end, end + 128))) continue;
    for (const part of match[1].split(",").slice(0, MAX_CANDIDATES)) {
      const found = /^RoomClient(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (found) names.add(found[1] ?? "RoomClient");
    }
  }
  return names;
}

function reconnectLocation(code, source) {
  const names = roomClientNames(code, source);
  if (!names.size) return;
  for (const match of candidates(code, ROOM_CONSTRUCTOR)) {
    if (!names.has(match[1])) continue;
    const start = match.index + match[0].length;
    const end = matchingEnd(code, start - 1);
    if (end < 0) continue;
    const options = withoutNestedFunctions(code.slice(start, end - 1));
    const status = /\bonStatusChange\s*[:(]/.exec(options);
    if (status && /\bonSnapshot\s*[:(]/.test(options)) return start + status.index;
  }
}

function mixedClockLocation(code) {
  for (const match of candidates(code, CLOCK_FUNCTION)) {
    const block = callableBody(code, match.index + match[0].length - 1);
    if (!block) continue;
    const body = withoutNestedFunctions(code.slice(block.start, block.end - 1));
    const sample = CLOCK_SAMPLE.exec(body);
    if (sample && [...candidates(body, ELAPSED_SAMPLE)].some(elapsed => elapsed[1] === sample[1])) {
      return block.start + sample.index;
    }
  }
}

function settlementLocation(code) {
  for (const { start, body } of roomBodies(code)) {
    if (!/\bresultUnits\s*=\s*(?!=)/.test(body)) continue;
    const schedule = SETTLEMENT_SCHEDULE.exec(body);
    if (schedule) return start + schedule.index;
  }
}

export function reviewRoomSource({ code, source }, server, emit) {
  const reconnect = reconnectLocation(code, source);
  if (reconnect !== undefined) emit("SOURCE_ROOM_RECONNECT_REVIEW", reconnect);
  if (!server) return;
  const clock = mixedClockLocation(code);
  if (clock !== undefined) emit("SOURCE_ROOM_CLOCK_REVIEW", clock);
  const settlement = settlementLocation(code);
  if (settlement !== undefined) emit("SOURCE_ROOM_SETTLEMENT_REVIEW", settlement);
}
