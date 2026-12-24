import { posix } from "node:path";
import { readRegularFile } from "./quality-plan.mjs";

const DIRECTORY = "test/randseed/";
const REQUIRED = ["cold-start", "slow-io", "multi-room"];
const MAX_FILES = 40;
const MAX_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_DEPTH = 4;
const MAX_IMPORTS = 32;
const MAX_IMPORT_LENGTH = 640;
const MODULE_START = /^[\t ]*(?:import|export)\b/gm;
const IMPORT_FROM = /^import\s+(?:(?:[\w$*, \t]{1,120})?(?:\s*\{[\w$, \r\n\t]{0,360}\})?\s+from\s+)?(['"])(\.\/[\w./-]+)\1/;
const EXPORT_FROM = /^export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[\w$, \r\n\t]{0,360}\})\s+from\s+(['"])(\.\/[\w./-]+)\1/;
const MODULE_FILE = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.[cm]?[jt]s$/;

function* localImports(snapshot) {
  let count = 0;
  for (const match of snapshot.code.matchAll(MODULE_START)) {
    if (count++ >= MAX_IMPORTS) return;
    const start = match.index;
    const end = start + MAX_IMPORT_LENGTH;
    const line = snapshot.source.slice(start, end).trimStart();
    const entry = IMPORT_FROM.exec(line) ?? EXPORT_FROM.exec(line);
    if (!entry || !MODULE_FILE.test(entry[2].slice(2))) continue;
    const target = posix.join(posix.dirname(snapshot.file), entry[2]);
    if (target.startsWith(DIRECTORY) && target.length <= 240) yield target;
  }
}

function readSnapshot(root, file, sourceSnapshot, remaining) {
  try {
    const { contents } = readRegularFile(root, file, Math.min(MAX_FILE_BYTES, remaining));
    if (!contents) return null;
    const source = new TextDecoder("utf-8", { fatal: true }).decode(contents);
    const snapshot = sourceSnapshot(file, source);
    return { snapshot, bytes: contents.byteLength };
  } catch {
    return null;
  }
}

function visit(root, file, sourceSnapshot, state) {
  if (state.files.has(file)) return state.files.get(file);
  if (state.files.size >= MAX_FILES || state.remaining <= 0) return null;
  const entry = readSnapshot(root, file, sourceSnapshot, state.remaining);
  const snapshot = entry?.snapshot ? { ...entry.snapshot, scenarios: new Set() } : null;
  state.remaining -= entry?.bytes ?? 0;
  state.files.set(file, snapshot);
  return snapshot;
}

function traceScenario(root, id, sourceSnapshot, state) {
  const entry = DIRECTORY + id + ".test.mjs";
  const queue = [{ file: entry, depth: 0 }];
  const scheduled = new Set([entry]);
  for (const { file, depth } of queue) {
    const snapshot = visit(root, file, sourceSnapshot, state);
    if (!snapshot) continue;
    snapshot.scenarios.add(id);
    if (depth >= MAX_DEPTH) continue;
    for (const target of localImports(snapshot)) {
      if (scheduled.has(target) || scheduled.size >= MAX_FILES) continue;
      scheduled.add(target);
      queue.push({ file: target, depth: depth + 1 });
    }
  }
}

export function readScenarioSnapshots(root, quality, sourceSnapshot) {
  const state = { files: new Map(), remaining: MAX_BYTES };
  for (const id of REQUIRED) {
    if (quality?.scenarios?.includes(id)) traceScenario(root, id, sourceSnapshot, state);
  }
  return [...state.files.values()].filter(Boolean);
}
