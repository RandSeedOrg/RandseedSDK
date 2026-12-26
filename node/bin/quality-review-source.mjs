import { callableBody, matchingEnd, roomBodies, withoutNestedFunctions } from "./quality-room-source.mjs";

const MAX_CANDIDATES = 128;
const IMPORT = /^import\s*\{([\w$ ,\r\n\t]+)\}\s*from\b/gm;
const ROOM_CONSTRUCTOR = /\bnew\s+([\w$]+)\s*\(\s*\{/g;
const CLOCK_FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+[\w$]+\s*\(/gm;
const CLOCK_SAMPLE = /\b([\w$]+)\s*\.\s*serverTimeMs\s*!?\s*-/;
const ELAPSED_SAMPLE = /\b([\w$]+)\s*\.\s*elapsedSeconds\s*-/g;
const SETTLEMENT_SCHEDULE = /\b[\w$]+\s*\.\s*(?:schedule|enqueue)\w*Settlement\s*\(/;
const PENDING_WRITE = /\bawait\s+(?:[\w$]+\s*\.\s*)?(?=[\w$]*(?:pending|inflight))(?=[\w$]*(?:flush|drain|write|persist))[\w$]+\s*\(/i;
const READ_DEADLINE = /\b(?:const|let)\s+([\w$]+)\s*=\s*Date\s*\.\s*now\s*\(\s*\)\s*\+\s*[\w$]+/;
const BOUNDED_DATA_READ = /\bawait\s+[\w$.]*(?:timeout|deadline|budget)[\w$]*\s*\(\s*((?:[\w$]+\s*\.\s*){1,3}data\s*\.\s*get)\s*(?:<[^<>;\r\n]{1,160}>)?\s*\(/gi;
const ASYNC_READ_TASK = /\b(?:const|let)\s+[\w$]+\s*=\s*\(\s*async\s*\(\s*\)/g;
const MAX_READ_SCOPE = 8_192;

// Recognize only short, local evidence chains in server functions.
const CLOCK_NAME = String.raw`[a-zA-Z_$][\w$]*`;
const CLOCK_PATH = String.raw`${CLOCK_NAME}(?:\s*\?\.\s*${CLOCK_NAME}|\s*\.\s*${CLOCK_NAME}){0,2}`;
const DOT = String.raw`\s*\??\.\s*`;
const INPUT_TIME = String.raw`(?:input|playerInput|tickInput)${DOT}timestamp\b`;
const ROOM_TIME = String.raw`(?:ctx|context|roomContext|tickContext)${DOT}serverTimeMs\b`;
const CHECK_CLOCK = String.raw`${CLOCK_PATH}\s*\(\s*`;
const CLOCK_CHOICE = new RegExp(
  String.raw`^[ \t]*(?:(?:const|let)\s+(${CLOCK_NAME})\s*=\s*|return\s+)(?:` +
  String.raw`${INPUT_TIME}\s*(?:\?\?|\|\|)\s*${ROOM_TIME}|` +
  String.raw`${CHECK_CLOCK}${INPUT_TIME}\s*\)\s*\?\s*${INPUT_TIME}\s*:\s*(?:${CHECK_CLOCK}${ROOM_TIME}\s*\)\s*\?\s*)?${ROOM_TIME})`, "gm",
);
const PRESENT_TIME = /^(?:[^\r\n;{}]*[;\r\n])\s*return\s+(?:[\w$]+\s*\.\s*)?(?:format|render|display)(?:Countdown|Calendar|Date|Time)\s*\(\s*([\w$]+)\s*(?:[,)]|$)/;
const CLIENT_CALENDAR = String.raw`(?:data|payload|(?:input|request)${DOT}data)${DOT}(?:client(?:Day|Date|TimeMs|EpochMs)|(?:claim|reward|reset)(?:Day|Date)|day(?:Key)?|epochMs)\b`;
const ELIGIBILITY_FIELD = String.raw`(?:last(?:Daily)?(?:Claim|Reward)(?:Day|Date|At(?:Ms)?)(?:ByPlayer)?|next(?:Eligible|Claim|Reward)(?:At(?:Ms)?|Day)|cooldown(?:Ends|Until)(?:At)?(?:Ms)?)\b`;
const ELIGIBILITY_STATE = String.raw`(?:state|room|player|profile|account|wallet)${DOT}${ELIGIBILITY_FIELD}(?:\s*\[\s*${CLOCK_NAME}\s*\])?`;
const STATE_OPERAND = String.raw`(?:${ELIGIBILITY_STATE}|\(\s*${ELIGIBILITY_STATE}(?:\s*(?:\|\||\?\?)\s*0?)?\s*\))`;
const DAY_VALUE = String.raw`(?:${CLIENT_CALENDAR}|${CLOCK_NAME})`;
const COMPARISON = String.raw`(?:===?|!==?|[<>]=?)`;
const ELIGIBILITY = new RegExp(String.raw`^\s*(?:(${DAY_VALUE})\s*${COMPARISON}\s*${STATE_OPERAND}|${STATE_OPERAND}\s*${COMPARISON}\s*(${DAY_VALUE}))\s*$`);
const CALENDAR_BINDING = new RegExp(
  String.raw`\bconst\s+(${CLOCK_NAME})\s*=\s*(${CLIENT_CALENDAR}|` +
  String.raw`(?:normalize|parse|coerce|resolve)[\w$]{0,40}(?:Day|Date)[\w$]{0,16}\s*\(\s*${CLIENT_CALENDAR}(?:\s*,\s*${CLOCK_PATH})?\s*\))[ \t]*(?=;|\r?$)`, "gm",
);
const IF_CONDITION = /\bif\s*\(/g;
const RETURNS_FROM_GATE = /^\s*(?:\{\s*)?return\b/;
const MAX_ELIGIBILITY_CONDITION = 1_024;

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

function clientEligibilityLocation(body) {
  const bindings = [...candidates(body, CALENDAR_BINDING)];
  for (const gate of candidates(body, IF_CONDITION)) {
    const opening = gate.index + gate[0].length - 1;
    const end = matchingEnd(body, opening, Math.min(body.length, opening + MAX_ELIGIBILITY_CONDITION));
    if (end < 0 || !RETURNS_FROM_GATE.test(body.slice(end))) continue;
    const comparison = ELIGIBILITY.exec(body.slice(opening + 1, end - 1));
    if (!comparison) continue;
    const value = comparison[1] ?? comparison[2];
    // Only follow a const in the same uninterrupted lexical block.
    if (value.includes(".")) return gate.index;
    const binding = bindings.find(match => match[1] === value && match.index < gate.index
      && !/[{}]/.test(body.slice(match.index + match[0].length, gate.index)));
    if (binding) return binding.index;
  }
}

function clockAuthorityInBody(body) {
  if (body.length > MAX_READ_SCOPE) return;
  for (const choice of candidates(body, CLOCK_CHOICE)) {
    const tail = body.slice(choice.index + choice[0].length);
    if (choice[1] && PRESENT_TIME.exec(tail)?.[1] === choice[1]) continue;
    return choice.index;
  }
  return clientEligibilityLocation(body);
}

function clockAuthorityLocation(code) {
  for (const { start, body } of roomBodies(code)) {
    const index = clockAuthorityInBody(body);
    if (index !== undefined) return start + index;
  }
  for (const match of candidates(code, CLOCK_FUNCTION)) {
    const block = callableBody(code, match.index + match[0].length - 1);
    if (!block || block.end - block.start > MAX_READ_SCOPE) continue;
    const body = withoutNestedFunctions(code.slice(block.start, block.end - 1));
    const index = clockAuthorityInBody(body);
    if (index !== undefined) return block.start + index;
  }
}

function settlementLocation(code) {
  for (const { start, body } of roomBodies(code)) {
    if (!/\bresultUnits\s*=\s*(?!=)/.test(body)) continue;
    const schedule = SETTLEMENT_SCHEDULE.exec(body);
    if (schedule) return start + schedule.index;
  }
}

function constrainedDataRead(body, deadline) {
  const remaining = deadline.replace(/\$/g, "\\$") + "\\s*-\\s*Date\\s*\\.\\s*now\\s*\\(\\s*\\)";
  const remainingBinding = new RegExp("\\b(?:const|let)\\s+([\\w$]+)\\s*=\\s*" + remaining, "g");
  for (const read of candidates(body, BOUNDED_DATA_READ)) {
    const argsStart = read.index + read[0].indexOf("(");
    const end = matchingEnd(body, argsStart, Math.min(body.length, argsStart + MAX_READ_SCOPE));
    if (end < 0) continue;
    const args = body.slice(argsStart + 1, end - 1);
    const direct = new RegExp(",\\s*" + remaining + "\\s*$").test(args);
    const bindings = [...candidates(body.slice(0, read.index), remainingBinding)];
    const bound = bindings.some(([, name]) => new RegExp(",\\s*" + name.replace(/\$/g, "\\$") + "\\s*$").test(args));
    if (direct || bound) return read.index + read[0].indexOf(read[1]);
  }
}

function* readScopes(body, direct, start) {
  yield { code: direct.slice(start), start };
  for (const task of candidates(direct.slice(start), ASYNC_READ_TASK)) {
    const next = start + task.index + task[0].length;
    const opening = /^\s*=>\s*\{/.exec(body.slice(next));
    if (!opening) continue;
    const brace = next + opening[0].length - 1;
    const end = matchingEnd(body, brace, Math.min(body.length, brace + MAX_READ_SCOPE));
    if (end < 0 || !/^\s*\)\s*\(\s*\)/.test(body.slice(end))) continue;
    yield { code: withoutNestedFunctions(body.slice(brace + 1, end - 1)), start: brace + 1 };
  }
}

export function* readBudgetEvidence(code) {
  for (const match of candidates(code, CLOCK_FUNCTION)) {
    const block = callableBody(code, match.index + match[0].length - 1);
    if (!block || block.end - block.start > MAX_READ_SCOPE) continue;
    const body = code.slice(block.start, block.end - 1);
    const direct = withoutNestedFunctions(body);
    const flush = PENDING_WRITE.exec(direct);
    if (!flush) continue;
    const flushEnd = matchingEnd(direct, flush.index + flush[0].length - 1);
    if (flushEnd < 0) continue;
    const deadline = READ_DEADLINE.exec(direct.slice(0, flush.index))?.[1];
    if (!deadline) continue;
    for (const scope of readScopes(body, direct, flushEnd)) {
      const read = constrainedDataRead(scope.code, deadline);
      if (read !== undefined) yield {
        index: block.start + scope.start + read,
        flushStart: block.start + flush.index,
        flushEnd: block.start + flushEnd,
        bodyStart: block.start,
        bodyEnd: block.end,
      };
    }
  }
}

export function reviewRoomSource({ code, source }, server, emit) {
  const reconnect = reconnectLocation(code, source);
  if (reconnect !== undefined) emit("SOURCE_ROOM_RECONNECT_REVIEW", reconnect);
  if (!server) return;
  const authority = clockAuthorityLocation(code);
  if (authority !== undefined) emit("SOURCE_ROOM_CLOCK_AUTHORITY_REVIEW", authority);
  const clock = mixedClockLocation(code);
  if (clock !== undefined) emit("SOURCE_ROOM_CLOCK_REVIEW", clock);
  const settlement = settlementLocation(code);
  if (settlement !== undefined) emit("SOURCE_ROOM_SETTLEMENT_REVIEW", settlement);
  const readBudget = readBudgetEvidence(code).next().value;
  if (readBudget) emit("SOURCE_ROOM_READ_BUDGET_REVIEW", readBudget.index);
}
