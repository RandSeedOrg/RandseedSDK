import { closeSync, constants, fstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join, posix } from "node:path";
import { scanRoom } from "./quality-room-source.mjs";
import { createLinks } from "./quality-source-links.mjs";
import { roomProfileReview } from "./quality-profile-source.mjs";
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
