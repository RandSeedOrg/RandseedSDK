import { closeSync, constants, fstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join, posix } from "node:path";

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
const ROOM_CALLBACK = /^[ \t]*(?:(?:export\s+)?(?:async\s+)?function\s+|async\s+)?(?:tick|onPlayerJoin)\s*(?::\s*(?:async\s+)?)?\([^()]{0,512}\)\s*(?:=>\s*)?\{/gm;
const WALL_CLOCK = /(?<![\w$.])(?:Date\s*\.\s*now|new\s+Date)\s*\(\s*\)/;
const AWAIT_IO = /\bawait\s+(?:(?:globalThis\s*\.\s*)?fetch|(?:[\w$]+\s*\.\s*)?(?:data|gameData)\s*\.\s*(?:get|list|mutate))\s*\(/;
const ADVICE = {
  SOURCE_SHELL_ESCAPE: [
    "Direct access to a parent, top, or opener window may be incompatible with the RandSeed browser runtime.",
    "Use the documented browser SDK host connection. Rebuild and run preflight to check the shipped browser assets.",
  ],
  SOURCE_ROOM_WALL_CLOCK: [
    "This Room callback reads the process wall clock. Check whether the value affects a gameplay decision.",
    "Use the authoritative callback clock, such as ctx.serverTimeMs for a supported Guard v2 tick, for replayable decisions.",
  ],
  SOURCE_ROOM_AWAIT_IO: [
    "This Room callback awaits network or game data I/O on the callback path.",
    "Bound the work and the wait. Keep slow pagination out of the callback and preserve state and revision guarantees.",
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

function scanRoom(code, emit) {
  const callback = new RegExp(ROOM_CALLBACK);
  let match;
  while ((match = callback.exec(code))) {
    const start = callback.lastIndex;
    const end = closingAfter(code, start, "{", "}");
    const body = code.slice(start, end);
    const wallClock = WALL_CLOCK.exec(body);
    const awaitIo = AWAIT_IO.exec(body);
    if (wallClock) emit("SOURCE_ROOM_WALL_CLOCK", start + wallClock.index);
    if (awaitIo) emit("SOURCE_ROOM_AWAIT_IO", start + awaitIo.index);
    callback.lastIndex = end;
  }
}

function scanFile(file, source, plan, fixes) {
  const lines = source.split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.some(line => line.length > MAX_LINE_LENGTH)) return;
  if (/^\s*(?:\/\/|\/\*)[^\r\n]*?(?:@generated|auto-generated|automatically generated|do not edit)/i.test(source.slice(0, 1024))) return;
  const add = (code, line) => {
    if (fixes.length >= MAX_FINDINGS) return;
    const [reason, action] = ADVICE[code];
    fixes.push({ kind: "warning", code, file, line, reason, action });
  };
  const emit = (code, index) => {
    if (fixes.length < MAX_FINDINGS) add(code, source.slice(0, index).split(/\r\n|\r|\n/).length);
  };
  const code = codeOnly(source);
  const shell = SHELL.exec(code);
  if (shell) emit("SOURCE_SHELL_ESCAPE", shell.index);
  const browserFile = /(?:^|\/)(?:ui|frontend|client|browser|components|pages)\/|\.[jt]sx$/i.test(file);
  const serverFile = /(?:^|\/)(?:server|backend|room|rooms)(?:\/|\.[jt]s$)/i.test(file);
  if (!browserFile && (serverFile || plan?.backend)) scanRoom(code, emit);
  if (lines.length > LINE_LIMIT) add("SOURCE_FILE_LENGTH", LINE_LIMIT + 1);
}

export function inspectSource(root, plan, report) {
  const limits = { entries: MAX_ENTRIES, bytes: MAX_TOTAL_BYTES };
  const output = plan?.frontend && posix.normalize(plan.frontend).replace(/\/$/, "");
  const fixes = [];
  for (const file of files(root, "", output, 0, limits)) {
    if (fixes.length >= MAX_FINDINGS || limits.bytes === 0) break;
    const source = readSource(join(root, file), limits);
    if (source !== null) scanFile(file, source, plan, fixes);
  }
  report.fixes.push(...fixes);
}
