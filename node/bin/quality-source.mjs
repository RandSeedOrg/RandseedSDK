import { closeSync, constants, fstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join, posix } from "node:path";
import { callableBody, matchingEnd, scanRoom } from "./quality-room-source.mjs";
import { createLinks } from "./quality-source-links.mjs";
import { roomProfileReview, sdkConstructions } from "./quality-profile-source.mjs";
import { roomObservationReview } from "./quality-room-connection.mjs";
import { roomLifecycleReview } from "./quality-room-lifecycle.mjs";
import { reviewRoomSource } from "./quality-review-source.mjs";

const MAX_ENTRIES = 4_000;
const MAX_DEPTH = 12;
const MAX_PATH_LENGTH = 256;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_LINE_LENGTH = 2_048;
const MAX_FINDINGS = 40;
const LINE_LIMIT = 500;
const ACTION_EXPRESSION_LIMIT = 4_096;
const GUARDED_ACTION_REVIEW = "SOURCE_ROOM_GUARDED_ACTION_REVIEW";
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
    } else if (entry.isFile() && SOURCE.test(entry.name) && !NON_SOURCE.test(entry.name)) {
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

function scanFile(snapshot, plan, fixes, follow) {
  const { file, source, code, lineCount } = snapshot;
  const add = (code, line, via) => {
    if (fixes.length >= MAX_FINDINGS) return;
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
  const browserFile = /(?:^|\/)(?:ui|frontend|client|browser|components|pages)\/|\.[jt]sx$/i.test(file);
  const serverFile = /(?:^|\/)(?:server|backend|room|rooms)(?:\/|\.[jt]s$)/i.test(file);
  const gameModule = /(?:^|\/)(?:server|room|game)[^/]*\.[cm]?[jt]s$/i.test(file);
  const server = !browserFile && (serverFile || (plan?.backend && gameModule));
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

function declaredGuardedActions(snapshots) {
  const names = new Set();
  for (const { code, source, file } of snapshots) {
    if (!/(?:^|\/)(?:server|backend|rooms?)(?:\/|[._-])|manifest\.[cm]?[jt]s$/i.test(file)) continue;
    const start = /\bguardedHumanActions\s*:\s*\[/.exec(code);
    if (!start) continue;
    const bracket = start.index + start[0].length - 1;
    const end = matchingEnd(code, bracket, Math.min(code.length, bracket + ACTION_EXPRESSION_LIMIT));
    if (end < 0) continue;
    const entries = source.slice(bracket + 1, end - 1).split(",").map(entry => entry.trim());
    if (entries.at(-1) === "") entries.pop();
    const literals = entries.map(entry => /^(['"])([a-z0-9_]{1,64})\1$/.exec(entry)?.[2]);
    if (literals.length <= 64 && literals.every(Boolean)) literals.forEach(name => names.add(name));
  }
  return names;
}

const escapeActionPattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function guardedReceiver(code, { index, variable }) {
  if (variable) return variable;
  const before = code.slice(Math.max(0, index - 384), index);
  return /(?:^|[\r\n])\s*(this\.[\w$]+)\s*=\s*(?:[\w$.]+\s*\?[^;]{0,256}:\s*)?$/.exec(before)?.[1];
}

function typeOnlyArgument(snapshot, offset, names) {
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
  return names.has(type);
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

function missingSerializedAction(code, method) {
  if (!method) return;
  const pattern = new RegExp("^[ \\t]*(?:(?:private|public|protected|async)\\s+)*" +
    escapeActionPattern(method) + "\\s*\\(", "gm");
  const match = pattern.exec(code);
  if (!match || pattern.test(code)) return;
  const body = callableBody(code, match.index + match[0].length - 1);
  if (!body || body.end - body.start > ACTION_EXPRESSION_LIMIT) return;
  const contents = code.slice(body.start, body.end);
  const payload = /\bconst\s+([\w$]+)(?:\s*:[^=;\r\n]+)?\s*=\s*\{\s*type\s*:/.exec(contents)?.[1];
  if (!payload) return;
  const escaped = escapeActionPattern(payload);
  const returnsPayload = new RegExp("\\breturn\\s+" + escaped + "\\s*[;}\\r\\n]").test(contents);
  const uncertain = /\baction\s*:|\.\.\./.test(contents) ||
    new RegExp("\\b" + escaped + "\\s*(?:\\.\\s*action\\b|\\[)|[(,]\\s*" + escaped + "\\s*[,)]").test(contents);
  if (!returnsPayload || uncertain) return;
  const guard = new RegExp("\\b" + escaped + "\\s*\\.\\s*actionGuard\\s*=(?!=)").exec(contents);
  if (guard) return body.start + guard.index;
}

function guardedActionFinding(snapshot, construction, names) {
  const { code } = snapshot;
  const receiver = guardedReceiver(code, construction);
  if (!receiver) return;
  const send = new RegExp("(?<![\\w$.])" + escapeActionPattern(receiver) + "\\s*\\??\\.\\s*sendAction\\s*\\(", "g");
  send.lastIndex = construction.index;
  let examined = 0;
  for (const call of code.matchAll(send)) {
    if (examined++ === 32) return;
    const offset = call.index + call[0].length;
    if (typeOnlyArgument(snapshot, offset, names)) return call.index;
    const missing = missingSerializedAction(code, localPayloadBuilder(code, offset, call.index));
    if (missing !== undefined) return missing;
  }
}

function inspectGuardedActionSource(snapshots, fixes) {
  const names = declaredGuardedActions(snapshots);
  if (!names.size) return;
  for (const snapshot of snapshots) {
    if (fixes.length >= MAX_FINDINGS) return;
    for (const construction of sdkConstructions(snapshot)) {
      if (construction.sdk !== "RoomClient") continue;
      const index = guardedActionFinding(snapshot, construction, names);
      if (index === undefined) continue;
      fixes.push({
        kind: "warning", code: GUARDED_ACTION_REVIEW, file: snapshot.file, line: lineAt(snapshot.source, index),
        field: "data.action", reason: "This RoomClient appears to send guarded data with a game-owned type but no platform action field.",
        action: "Check the declared guarded intent sends data.action and the original data.actionGuard. Preserve the game's type and existing checks. Use createGameplayAction when adopting a compatible gameplay profile. Leave unrelated requests on their existing paths, and verify the sent data and server outcome in an offline scenario.",
      });
      break;
    }
  }
}

export function inspectSource(root, plan, report, targetObservationProtocol) {
  const limits = { entries: MAX_ENTRIES, bytes: MAX_TOTAL_BYTES };
  const output = plan?.frontend && posix.normalize(plan.frontend).replace(/\/$/, "");
  const snapshots = [];
  for (const file of files(root, "", output, 0, limits)) {
    if (limits.bytes === 0) break;
    const source = readSource(join(root, file), limits);
    const snapshot = source !== null && sourceSnapshot(file, source);
    if (snapshot) snapshots.push(snapshot);
  }
  const follow = createLinks(snapshots);
  const fixes = [];
  inspectObservation(snapshots, targetObservationProtocol, report, fixes);
  if (plan?.backend) inspectGuardedActionSource(snapshots, fixes);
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
