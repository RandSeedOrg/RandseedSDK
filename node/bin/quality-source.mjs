import { closeSync, constants, fstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join, posix } from "node:path";
import { callableBody, matchingEnd, scanRoom } from "./quality-room-source.mjs";
import { createLinks } from "./quality-source-links.mjs";
import { roomProfileReview, sdkConstructions } from "./quality-profile-source.mjs";
import { recordOriginFindings, shellOriginReview } from "./quality-shell-origin.mjs";
import { playBaseReview } from "./quality-play-base.mjs";
import { roomObservationReview } from "./quality-room-connection.mjs";
import { roomLifecycleReview } from "./quality-room-lifecycle.mjs";
import { reviewRoomSource } from "./quality-review-source.mjs";
import { createGuardSetReview } from "./quality-guarded-source.mjs";
import { writeReadFinding } from "./quality-write-gate.mjs";

import { actionCoverage } from "./quality-action-coverage.mjs";
import { dataRecoveryCoverage } from "./quality-data-recovery.mjs";
import { historyCoverage } from "./quality-history-source.mjs";
import { resultCoverage } from "./quality-result-source.mjs";
import { readScenarioSnapshots } from "./quality-scenario-files.mjs";
import { scenarioEvidenceCoverage } from "./quality-scenario-source.mjs";
import { inspectPaymentCoverage, paymentSourceSites } from "./quality-payment-source.mjs";

const MAX_ENTRIES = 4_000;
const MAX_DEPTH = 12;
const MAX_PATH_LENGTH = 256;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_RUST_SOURCE_BYTES = 1024 * 1024;
const MAX_LINE_LENGTH = 2_048;
const MAX_FINDINGS = 40;
const MAX_COVERAGE_PER_KIND = 12;
const LINE_LIMIT = 500;
const ACTION_EXPRESSION_LIMIT = 4_096;
const GUARDED_ACTION_REVIEW = "SOURCE_ROOM_GUARDED_ACTION_REVIEW";
const GUARDED_ACTION_GATE = "ROOM_GUARDED_ACTION_UNVERIFIED";
const WRITE_READ_REVIEW = "SOURCE_ROOM_READ_BUDGET_REVIEW";
const IGNORED_DIRS = new Set([
  "build", "dist", "out", "target", "coverage", "generated", "vendor", "vendors",
  "node_modules", "third_party", "third-party", "test", "tests", "__tests__",
  "fixtures", "__fixtures__", "public", "static",
]);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const NON_SOURCE = /(?:\.d|\.test|\.spec|\.min|\.bundle|\.generated)\.[^.]+$/i;
const SHELL = /(?<![\w$.])(?:(?:globalThis\s*\.\s*)?window\s*\.\s*(?:parent|top|opener)|globalThis\s*\.\s*(?:parent|top|opener)|(?:parent|top)\s*\.\s*location)\b/;
const ADVICE = {
  SOURCE_SHELL_ESCAPE: [
    "Direct access to a parent, top, or opener window may be incompatible with the RandSeed browser runtime.",
    "Use the documented browser SDK host connection. Rebuild and run preflight to check the shipped browser assets.",
  ],
  SOURCE_ROOM_WALL_CLOCK: [
    "This Room callback reads the process wall clock. Review whether it changes replayable decisions or persisted timestamps.",
    "Use the authoritative callback clock for replayable decisions. Keep elapsed time separate from persisted epoch milliseconds.",
  ],
  SOURCE_ROOM_AWAIT_IO: [
    "This Room callback awaits network or game data I/O on the callback path.",
    "Keep slow I/O out of the callback. Test delayed reads and recover failed writes with revision checks and idempotent retries.",
  ],
  SOURCE_ROOM_RECONNECT_REVIEW: [
    "This RoomClient handles both connection and snapshot events. Their delivery order can affect input and the displayed result.",
    "In multi-room, test both event orders for the current connection, late old-room events, and a final snapshot after close. Render the terminal state with input locked.",
  ],
  SOURCE_ROOM_CLOCK_AUTHORITY_REVIEW: [
    "This Room server path appears to use payload time or prefer an input timestamp for a clock decision. Review which time source controls eligibility.",
    "Prefer ctx.serverTimeMs for authoritative decisions. Use a fallback only when the host verifies it and preserves it on replay. For calendar resets or cooldowns, consider an authoritativeClock scenario.",
  ],
  SOURCE_ROOM_CLOCK_REVIEW: [
    "This server function computes deltas from both host time and elapsed time. Confirm a missing host sample is counted only once.",
    "In clock, test present, missing and recovered samples and verify the projected clock on an empty tick. Keep elapsed and persisted epoch time separate.",
  ],
  SOURCE_ROOM_SETTLEMENT_REVIEW: [
    "This Room callback both produces result units and schedules settlement. A result event alone cannot verify that game records were written.",
    "In cold-start and slow-io, fail the write after the last tick, restart and retry from durable pending state. Assert the same match ID only settles once.",
  ],
  SOURCE_ROOM_READ_BUDGET_REVIEW: [
    "This Room server path waits for a pending write before spending the remaining deadline on an authoritative data read.",
    "Test an exhausted read, a stale result during a pending write, and a fresh read after write acknowledgment. Keep wallet-dependent actions gated until authoritative state is verified, preserve unrelated actions and original request identities, and never replay an uncertain result.",
  ],
  SOURCE_FILE_LENGTH: [
    "This source file exceeds the 500-line review threshold.",
    "Consider extracting a cohesive responsibility into a separate module.",
  ],
};

// Read a bounded directory before sorting so filesystem iteration order
// does not determine which children of a directory are checked.
function entries(path, limits) {
  const found = [];
  let directory;
  try {
    directory = opendirSync(path);
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      if (limits.entries === 0) return [];
      limits.entries -= 1;
      found.push(entry);
    }
  } catch {
    return [];
  } finally {
    directory?.closeSync();
  }
  return found.sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name));
}

function* files(root, directory, output, depth, limits) {
  for (const entry of entries(join(root, directory), limits)) {
    if (!/^[a-z0-9_][a-z0-9_.-]*$/i.test(entry.name)) continue;
    const file = posix.join(directory, entry.name);
    if (file.length > MAX_PATH_LENGTH || file === output) continue;
    if (entry.isDirectory() && depth < MAX_DEPTH && !IGNORED_DIRS.has(entry.name.toLowerCase())) {
      yield* files(root, file, output, depth + 1, limits);
    } else if (entry.isFile() && (SOURCE.test(entry.name) || file.endsWith(".rs")) && !NON_SOURCE.test(entry.name)) {
      yield file;
    }
  }
}

function readSource(path, limits) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > Math.min(MAX_FILE_BYTES, limits.bytes)) return null;
    const buffer = Buffer.alloc(info.size);
    limits.bytes -= buffer.length;
    const count = readSync(fd, buffer, 0, buffer.length, null);
    if (count !== info.size || buffer.includes(0)) return null;
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function blank(text) {
  return text.replace(/[^\r\n]/g, " ");
}

function closingAfter(text, start, open, close) {
  let depth = 1;
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === open) depth += 1;
    if (text[index] === close && --depth === 0) return index + 1;
  }
  return text.length;
}

function maskLogs(code) {
  const log = /^[ \t]*(?:console|logger)\.(?:log|info|debug|warn|error|trace)\s*\(/gm;
  let result = "";
  let start = 0;
  for (const match of code.matchAll(log)) {
    if (match.index < start) continue;
    const end = closingAfter(code, match.index + match[0].length, "(", ")");
    result += code.slice(start, match.index) + blank(code.slice(match.index, end));
    start = end;
  }
  return result + code.slice(start);
}

// Preserve character offsets and line breaks. These heuristics do not parse
// arbitrary TypeScript or inspect template interpolations.
function codeOnly(source) {
  const trivia = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;
  return maskLogs(source.replace(trivia, blank));
}

function sourceSnapshot(file, source) {
  const lines = source.split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.some(line => line.length > MAX_LINE_LENGTH)) return null;
  if (/^\s*(?:\/\/|\/\*)[^\r\n]*?(?:@generated|auto-generated|automatically generated|do not edit)/i.test(source.slice(0, 1024))) return null;
  return { file, source, code: codeOnly(source), lineCount: lines.length };
}

function lineAt(source, index) {
  return source.slice(0, index).split(/\r\n|\r|\n/).length;
}

function serverSource(file, plan) {
  const browserFile = /(?:^|\/)(?:ui|frontend|client|browser|components|pages)\/|\.[jt]sx$/i.test(file);
  const serverFile = /(?:^|\/)(?:server|backend|room|rooms)(?:\/|\.[jt]s$)/i.test(file);
  const gameModule = /(?:^|\/)(?:server|room|game)[^/]*\.[cm]?[jt]s$/i.test(file);
  return !browserFile && (serverFile || (plan?.backend && gameModule));
}

function scanFile(snapshot, plan, fixes, follow) {
  const { file, source, code, lineCount } = snapshot;
  const add = (code, line, via) => {
    if (fixes.length >= MAX_FINDINGS) return;
    if (code === WRITE_READ_REVIEW && fixes.some(fix => fix.code === code && fix.file === file && fix.line === line)) return;
    const [reason, action] = ADVICE[code];
    fixes.push({ kind: "warning", code, file, line, reason: via ? `${reason} See ${via}.` : reason, action });
  };
  const seenIo = new Set();
  const emit = (code, index, found) => {
    if (fixes.length >= MAX_FINDINGS) return;
    const line = lineAt(source, index);
    if (code === "SOURCE_ROOM_AWAIT_IO") {
      if (seenIo.has(line)) return;
      seenIo.add(line);
    }
    const location = found && `${found.module.file}:${lineAt(found.module.source, found.index)}`;
    const via = found?.operation ? `${location} (${found.operation})` : location;
    add(code, line, via);
  };
  const shell = SHELL.exec(code);
  if (shell) emit("SOURCE_SHELL_ESCAPE", shell.index);
  const server = serverSource(file, plan);
  if (server) {
    scanRoom(code, emit, (block, out) => follow(file, block, out));
  }
  if (lineCount > LINE_LIMIT) add("SOURCE_FILE_LENGTH", LINE_LIMIT + 1);
  if (plan?.backend) reviewRoomSource(snapshot, server, emit);
}

function reportObservation(report, fixes, target, counts) {
  const { found, conflicts, gaps } = counts;
  if (target === undefined && !gaps) return;
  const status = conflicts ? "FAIL" : gaps || !found ? "UNVERIFIED" : "PASS";
  const constructors = count => count === 1 ? "constructor" : "constructors";
  const unresolved = `Could not establish the target observation configuration for ${gaps} RoomClient ${constructors(gaps)}. Verify the target Play requirement and review the reported source.`;
  const code = {
    FAIL: "ROOM_OBSERVATION_TARGET_MISMATCH",
    UNVERIFIED: "ROOM_OBSERVATION_TARGET_UNVERIFIED",
    PASS: "ROOM_OBSERVATION_TARGET_MATCH",
  }[status];
  const message = {
    FAIL: `Found ${conflicts} RoomClient ${constructors(conflicts)} with options that conflict with declared Observation target ${target}. Review the reported source.`,
    UNVERIFIED: found ? unresolved : "No official browser RoomClient constructor could be verified in local source for the declared Observation target.",
    PASS: `Local source matches declared Observation target ${target} for ${found} recognized RoomClient ${constructors(found)}. Verify the target host and served bundle separately in Preview.`,
  }[status];
  (report.checks ??= []).push({ stage: "config", status, code, message });
  if (!found) fixes.push({ kind: "warning", code: "SOURCE_ROOM_OBSERVATION_REVIEW", file: "randseed.quality.json",
    reason: message, action: "Check where the game constructs the official browser RoomClient and verify its effective startup options with the declared target in authorized Preview. Commit any source changes and rerun preflight." });
}

function inspectObservation(snapshots, target, report, fixes) {
  const counts = { found: 0, conflicts: 0, gaps: 0 };
  for (const { snapshot, index, status, ...advice } of roomObservationReview(snapshots, target)) {
    counts.found++;
    if (status === "PASS") continue;
    if (status === "FAIL") counts.conflicts++;
    else counts.gaps++;
    const reserveConflict = status === "FAIL" && counts.conflicts === 1;
    if (fixes.length >= MAX_FINDINGS && !reserveConflict) continue;
    if (fixes.length >= MAX_FINDINGS) fixes.pop();
    fixes.push({ kind: status === "FAIL" ? "error" : "warning", code: "SOURCE_ROOM_OBSERVATION_REVIEW", file: snapshot.file,
      line: lineAt(snapshot.source, index), field: "observationProtocol", ...advice });
  }
  reportObservation(report, fixes, target, counts);
}

function disabledAt(code, index) {
  const base = Math.max(0, index - ACTION_EXPRESSION_LIMIT);
  const before = code.slice(base, index);
  for (const match of before.matchAll(/\bif\s*\(\s*(?:false|0)\s*\)\s*\{/g)) {
    const brace = base + match.index + match[0].length - 1;
    const end = matchingEnd(code, brace, Math.min(code.length, brace + ACTION_EXPRESSION_LIMIT));
    if (end > index) return true;
  }
  return /(?:\bif\s*\(\s*(?:false|0)\s*\)\s*(?:await\s+|return\s+)?|(?:\bfalse|\b0)\s*&&\s*)$/.test(before);
}

function manifestList(code, index) {
  const base = Math.max(0, index - ACTION_EXPRESSION_LIMIT);
  const prefix = code.slice(base, index);
  const candidates = /\b(?:return\s+|(?:export\s+)?const\s+([\w$]+)\s*(?::[^=;\r\n]+)?=\s*)\{/g;
  for (const match of prefix.matchAll(candidates)) {
    const brace = base + match.index + match[0].length - 1;
    const end = matchingEnd(code, brace, Math.min(code.length, brace + ACTION_EXPRESSION_LIMIT));
    if (end <= index || disabledAt(code, brace)) continue;
    const braces = code.slice(brace + 1, index).match(/[{}]/g) ?? [];
    if (braces.reduce((depth, item) => depth + (item === "{" ? 1 : -1), 0) !== 0) continue;
    if (match[1] === "manifest" && /^export\s/.test(match[0])) return true;
    const object = code.slice(brace, end);
    if (/\b(?:minPlayers|maxPlayers)\s*:\s*\d+/.test(object) && /\btickRateHz\s*:\s*\d+/.test(object)) return true;
  }
  return false;
}

function declaredGuardedActions(snapshots) {
  const names = new Set();
  const confirmed = new Set();
  for (const { code, source, file } of snapshots) {
    if (!/(?:^|\/)(?:server|backend|rooms?)(?:\/|[._-])|manifest\.[cm]?[jt]s$/i.test(file)) continue;
    const start = /\bguardedHumanActions\s*:\s*\[/.exec(code);
    if (!start || disabledAt(code, start.index)) continue;
    const bracket = start.index + start[0].length - 1;
    const end = matchingEnd(code, bracket, Math.min(code.length, bracket + ACTION_EXPRESSION_LIMIT));
    if (end < 0) continue;
    const entries = source.slice(bracket + 1, end - 1).split(",").map(entry => entry.trim());
    if (entries.at(-1) === "") entries.pop();
    const literals = entries.map(entry => /^(['"])([a-z0-9_]{1,64})\1$/.exec(entry)?.[2]);
    if (literals.length > 64 || !literals.every(Boolean)) continue;
    literals.forEach(name => names.add(name));
    if (manifestList(code, start.index)) literals.forEach(name => confirmed.add(name));
  }
  return { names, confirmed };
}

const escapeActionPattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function guardedReceiver(code, { index, variable }) {
  if (variable) return variable;
  const before = code.slice(Math.max(0, index - 384), index);
  return /(?:^|[\r\n])\s*(this\.[\w$]+)\s*=\s*(?:[\w$.]+\s*\?[^;]{0,256}:\s*)?$/.exec(before)?.[1];
}

function typeOnlyArgument(snapshot, offset) {
  const { code, source } = snapshot;
  const brace = /^\s*\{/.exec(code.slice(offset, offset + ACTION_EXPRESSION_LIMIT));
  if (!brace) return false;
  const start = offset + brace[0].length - 1;
  const end = matchingEnd(code, start, Math.min(code.length, start + ACTION_EXPRESSION_LIMIT));
  if (end < 0) return false;
  const object = code.slice(start, end);
  if (/\baction\b|\.\.\.|[\[{]/.test(object.slice(1))) return false;
  const raw = source.slice(start, end);
  if (/['"]action['"]\s*:/.test(raw)) return false;
  const type = /^\{\s*type\s*:\s*(['"])([a-z0-9_]{1,64})\1\s*[,}]/.exec(raw)?.[2];
  const key = /[,\s]\bactionGuard\s*:\s*/.exec(object);
  const absent = key && /^(?:undefined|null|false)\s*[,}]/.test(object.slice(key.index + key[0].length));
  return type && { type, guarded: Boolean(key) && !absent };
}

function localPayloadBuilder(code, offset, callIndex) {
  const argument = code.slice(offset, offset + ACTION_EXPRESSION_LIMIT);
  const direct = /^\s*this\.([\w$]+)\s*\(/.exec(argument);
  if (direct) return direct[1];
  const local = /^\s*([\w$]+)\s*[,)]/.exec(argument)?.[1];
  if (!local) return;
  const escaped = escapeActionPattern(local);
  const before = code.slice(Math.max(0, callIndex - ACTION_EXPRESSION_LIMIT), callIndex);
  const assignment = new RegExp("\\bconst\\s+" + escaped + "\\s*=\\s*this\\.([\\w$]+)\\s*\\(").exec(before);
  if (!assignment) return;
  const between = before.slice(assignment.index + assignment[0].length);
  if (new RegExp("\\b" + escaped + "\\s*[.\\[]|[(,]\\s*" + escaped + "\\s*[,)]").test(between)) return;
  return assignment[1];
}

function missingSerializedAction({ code, source }, method) {
  if (!method) return;
  const pattern = new RegExp("^[ \\t]*(?:(?:private|public|protected|async)\\s+)*" +
    escapeActionPattern(method) + "\\s*\\(", "gm");
  const match = pattern.exec(code);
  if (!match || pattern.test(code)) return;
  const body = callableBody(code, match.index + match[0].length - 1);
  if (!body || body.end - body.start > ACTION_EXPRESSION_LIMIT) return;
  const contents = code.slice(body.start, body.end);
  const declaration = /\bconst\s+([\w$]+)(?:\s*:[^=;\r\n]+)?\s*=\s*\{\s*type\s*:/.exec(contents);
  if (!declaration) return;
  const brace = body.start + declaration.index + declaration[0].lastIndexOf("{");
  const end = matchingEnd(code, brace, body.end);
  if (end < 0) return;
  const object = code.slice(brace, end);
  const escaped = escapeActionPattern(declaration[1]);
  const returnsPayload = new RegExp("\\breturn\\s+" + escaped + "\\s*[;}\\r\\n]").test(contents);
  const uncertain = /,\s*action\s*[:,}]|\.\.\.|\[/.test(object) || /['"]action['"]\s*:/.test(source.slice(brace, end)) ||
    new RegExp("\\b" + escaped + "\\s*(?:\\.\\s*action\\b|\\[)|[(,]\\s*" + escaped + "\\s*[,)]").test(contents);
  if (!returnsPayload || uncertain) return;
  const guard = new RegExp("\\b" + escaped + "\\s*\\.\\s*actionGuard\\s*=(?!=)").exec(contents);
  if (guard) {
    const index = body.start + guard.index;
    if (!disabledAt(code, index)) return index;
  }
}

function guardedSelection(snapshot, offset, method, hasDeclaredGuardSet) {
  const { code } = snapshot;
  const before = code.slice(Math.max(0, offset - ACTION_EXPRESSION_LIMIT), offset);
  const selection = /\bconst\s+([\w$]+)\s*=\s*([\w$]+)\.has\(\s*([\w$]+)\.type\s*\)/.exec(before);
  if (!selection || !hasDeclaredGuardSet(snapshot, selection[2])) return false;
  const [, condition, , intent] = selection.map(escapeActionPattern);
  const guard = new RegExp("\\bconst\\s+([\\w$]+)\\s*=\\s*" + condition + "\\s*\\?").exec(before)?.[1];
  if (!guard) return false;
  return new RegExp("\\bthis\\." + escapeActionPattern(method) + "\\(\\s*" + intent + "\\s*,\\s*" +
    escapeActionPattern(guard) + "\\s*\\)").test(before + code.slice(offset, offset + 256));
}

function stableGuardedReceiver(code, receiver, construction) {
  if (construction.variable) return code.startsWith("const", construction.index);
  const assignments = new RegExp("(?<![\\w$.])" + escapeActionPattern(receiver) + "\\s*=(?!=)\\s*", "g");
  const prior = Math.max(0, construction.index - 384);
  let found = false;
  for (const match of code.matchAll(assignments)) {
    const end = match.index + match[0].length;
    if (/^null\s*;/.test(code.slice(end, end + 32))) continue;
    if (found || match.index < prior || end > construction.index) return false;
    found = true;
  }
  return found;
}

function guardedActionFinding(snapshot, construction, { names, confirmed }, hasDeclaredGuardSet) {
  const { code } = snapshot;
  const receiver = guardedReceiver(code, construction);
  if (!receiver || disabledAt(code, construction.index)) return;
  const stable = stableGuardedReceiver(code, receiver, construction);
  const send = new RegExp("(?<![\\w$.])" + escapeActionPattern(receiver) + "\\s*\\??\\.\\s*sendAction\\s*\\(", "g");
  send.lastIndex = construction.index;
  let examined = 0;
  let advisory;
  for (const call of code.matchAll(send)) {
    if (examined++ === 32) break;
    if (disabledAt(code, call.index)) continue;
    const offset = call.index + call[0].length;
    const typed = typeOnlyArgument(snapshot, offset);
    if (typed && names.has(typed.type)) {
      if (stable && typed.guarded && confirmed.has(typed.type)) return { index: call.index, required: true };
      advisory ??= { index: call.index };
    }
    const method = localPayloadBuilder(code, offset, call.index);
    const missing = missingSerializedAction(snapshot, method);
    if (missing === undefined) continue;
    if (stable && guardedSelection(snapshot, offset, method, hasDeclaredGuardSet)) return { index: missing, required: true };
    advisory ??= { index: missing };
  }
  return advisory;
}

function guardedFileFinding(snapshot, actions, hasDeclaredGuardSet) {
  let advisory;
  for (const construction of sdkConstructions(snapshot)) {
    if (construction.sdk !== "RoomClient") continue;
    const finding = guardedActionFinding(snapshot, construction, actions, hasDeclaredGuardSet);
    if (finding?.required) return finding;
    advisory ??= finding;
  }
  return advisory;
}

function inspectGuardedActionSource(snapshots, report, fixes) {
  const actions = declaredGuardedActions(snapshots);
  if (!actions.names.size) return;
  const hasDeclaredGuardSet = createGuardSetReview(snapshots, actions.confirmed);
  let firstRequired;
  for (const snapshot of snapshots) {
    const finding = guardedFileFinding(snapshot, actions, hasDeclaredGuardSet);
    if (!finding) continue;
    const fix = {
      kind: "warning", code: GUARDED_ACTION_REVIEW, file: snapshot.file,
      line: lineAt(snapshot.source, finding.index), field: "data.action",
      reason: "This RoomClient appears to send guarded data with a game-owned type but no platform action field.",
      action: "Send data.action for the actual declared intent with the original data.actionGuard. Preserve the game's type and checks. Use createGameplayAction when adopting a compatible profile. Leave unrelated requests on their existing paths. Offline, assert the current-tick action applies, a stale-state Guard is rejected without effects, and the result matches the action ID. Commit and rerun the same preflight command.",
    };
    if (finding.required) firstRequired ??= fix;
    if (fixes.length < MAX_FINDINGS) fixes.push(fix);
  }
  if (!firstRequired) return;
  if (!fixes.includes(firstRequired)) fixes.splice(MAX_FINDINGS - 1, 1, firstRequired);
  const message = `${firstRequired.file}:${firstRequired.line} has static evidence of a declared guarded action sent without data.action. Verify the repaired payload and authoritative outcome with an offline test.`;
  (report.checks ??= []).push({
    stage: "config", status: "UNVERIFIED", code: GUARDED_ACTION_GATE, message,
    file: firstRequired.file, line: firstRequired.line,
  });
}

function inspectWriteReadSource(snapshots, plan, report, fixes) {
  const finding = writeReadFinding(snapshots, file => serverSource(file, plan));
  if (!finding) return;
  const { snapshot, index } = finding;
  const line = lineAt(snapshot.source, index);
  const reason = "A bounded wait can leave a write pending before reading the same record as authoritative.";
  const action = "Keep dependent actions unverified while the write is pending. After acknowledgement, reread the authoritative record and reject stale revisions. In an offline game scenario, hold a write past the wait limit and assert no effects, then confirm recovery and a fresh intent. Keep unrelated actions working and never replay an uncertain result. Commit and rerun the same preflight command.";
  if (fixes.length >= MAX_FINDINGS) fixes.splice(MAX_FINDINGS - 2, 1);
  fixes.push({ kind: "warning", code: WRITE_READ_REVIEW, file: snapshot.file, line, reason, action });
  const message = `${snapshot.file}:${line} has static evidence of an authoritative read after an unresolved write wait. Verify the pending and recovered outcomes with an offline test.`;
  (report.checks ??= []).push({
    stage: "config", status: "UNVERIFIED", code: "ROOM_WRITE_READ_UNVERIFIED", message, file: snapshot.file, line,
  });
}

function coverageCandidates(inspect, snapshots, context) {
  const seen = new Set();
  return inspect(snapshots, context).flatMap(({ snapshot, index, code, reason, action, field, advisory = false }) => {
    const file = snapshot.file;
    const line = lineAt(snapshot.source, index);
    const key = JSON.stringify([code, file, line, field]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ code, file, line, reason, action, advisory, ...(field && { field }) }];
  }).sort((left, right) => Number(left.advisory) - Number(right.advisory)).slice(0, MAX_COVERAGE_PER_KIND);
}

function reserveCoverageSlot(report, fixes, limit) {
  if (fixes.length < limit) return true;
  const required = report.checks?.find(check => check.code === GUARDED_ACTION_GATE);
  const advisory = fixes.findLastIndex(fix => fix.code === GUARDED_ACTION_REVIEW
    && (fix.file !== required?.file || fix.line !== required?.line));
  if (advisory < 0) return false;
  fixes.splice(advisory, 1);
  return true;
}

function recordRoomCoverage(report, fixes, { advisory, ...item }) {
  fixes.push({ kind: "warning", ...item });
  if (advisory) return;
  const { code, file, line, field, reason } = item;
  const intent = code === "SOURCE_ROOM_ACTION_COVERAGE" && field ? ` Action ${field}.` : "";
  (report.checks ??= []).push({
    stage: "config", status: "UNVERIFIED", code, file, line, ...(field && { field }),
    message: `${file}:${line}${intent} ${reason}`,
  });
}

function inspectRoomCoverage(snapshots, context, report, fixes, limit) {
  const batches = [actionCoverage, resultCoverage, historyCoverage, dataRecoveryCoverage, scenarioEvidenceCoverage]
    .map(inspect => coverageCandidates(inspect, snapshots, context));
  // Alternate among the categories so a single producer cannot use the available slots.
  for (let index = 0; index < MAX_COVERAGE_PER_KIND; index++) {
    for (const batch of batches) {
      const item = batch[index];
      if (!item) continue;
      if (!reserveCoverageSlot(report, fixes, limit)) return;
      recordRoomCoverage(report, fixes, item);
    }
  }
}

function readSnapshots(root, output) {
  const limits = { entries: MAX_ENTRIES, bytes: MAX_TOTAL_BYTES };
  const rustLimits = { bytes: MAX_RUST_SOURCE_BYTES };
  const snapshots = [];
  const rust = [];
  for (const file of files(root, "", output, 0, limits)) {
    const isRust = file.endsWith(".rs");
    const budget = isRust ? rustLimits : limits;
    if (budget.bytes === 0) continue;
    const source = readSource(join(root, file), budget);
    const snapshot = source !== null && sourceSnapshot(file, source);
    if (snapshot) (isRust ? rust : snapshots).push(snapshot);
  }
  return { snapshots, rust };
}

export function inspectSource(root, plan, report, targetObservationProtocol, { gameplay, quality } = {}) {
  const output = plan?.frontend && posix.normalize(plan.frontend).replace(/\/$/, "");
  const { snapshots, rust } = readSnapshots(root, output);
  const sites = paymentSourceSites([...snapshots, ...rust]);
  inspectPaymentCoverage(sites, quality, report, lineAt);
  if (quality) quality.paymentModules = sites.map(({ snapshot }) => snapshot.file);
  const follow = createLinks(snapshots);
  const fixes = [];
  const origins = [...shellOriginReview(snapshots), ...playBaseReview(snapshots)];
  const coverageLimit = MAX_FINDINGS - Number(origins.some(finding => finding.status === "FAIL"));
  inspectObservation(snapshots, targetObservationProtocol, report, fixes);
  if (plan?.backend) {
    inspectGuardedActionSource(snapshots, report, fixes);
    inspectWriteReadSource(snapshots, plan, report, fixes);
    const scenarioSnapshots = readScenarioSnapshots(root, quality, sourceSnapshot);
    inspectRoomCoverage(snapshots, { root, gameplay, quality, scenarioSnapshots, serverSource: file => serverSource(file, plan) },
      report, fixes, coverageLimit);
  }
  recordOriginFindings(report, fixes, origins, lineAt, MAX_FINDINGS);
  for (const { snapshot, index, code, reason, action } of roomLifecycleReview(snapshots)) {
    if (fixes.length >= MAX_FINDINGS) break;
    fixes.push({ kind: "warning", code, file: snapshot.file, line: lineAt(snapshot.source, index), reason, action });
  }
  for (const snapshot of snapshots) {
    if (fixes.length >= MAX_FINDINGS) break;
    scanFile(snapshot, plan, fixes, follow);
  }
  for (const { snapshot, index, reason, action } of roomProfileReview(snapshots)) {
    if (fixes.length >= MAX_FINDINGS) break;
    fixes.push({
      kind: "warning", code: "SOURCE_ROOM_PROFILE_REVIEW", file: snapshot.file,
      line: lineAt(snapshot.source, index), reason, action,
    });
  }
  report.fixes.push(...fixes);
}
