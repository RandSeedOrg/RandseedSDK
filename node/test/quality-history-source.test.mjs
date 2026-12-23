import assert from "node:assert/strict";
import { test } from "node:test";
import { historyCoverage } from "../bin/quality-history-source.mjs";

function snapshot(file, source) {
  const code = source.replace(/(["'])(?:\\.|(?!\1)[^\\\r\n])*\1|\/\/[^\r\n]*/g, text => " ".repeat(text.length));
  return { file, source, code, lineCount: source.split("\n").length };
}

const view = `
import { currentMatches as readGames } from './runtime.js';
export class Dashboard {
  show() {
    void readGames(windowSize, start)
      .then(result => this.patch({ history: normalize(result.items) }))
      .catch(() => {});
  }
}`;
const runtime = `
import { fetchPlayerMatchHistory as fetchRows } from '@randseed/game-sdk';
export async function currentMatches(max, offset) {
  return fetchRows({ gameId, limit: max, offset });
}`;
const context = { serverSource: file => file.startsWith("server/") };

function scan(client = view, wrapper = runtime, file = "web/dashboard.ts") {
  return historyCoverage([snapshot(file, client), snapshot("web/runtime.ts", wrapper)], context);
}

test("traces the official Archive binding through a named wrapper and localized silent catch", () => {
  const findings = scan();
  assert.equal(findings.length, 1);
  const [finding] = findings;
  assert.equal(finding.code, "SOURCE_ROOM_HISTORY_READBACK");
  assert.equal(finding.snapshot.file, "web/dashboard.ts");
  assert.match(finding.snapshot.source.slice(finding.index), /^catch/);
  assert.match(finding.action, /terminal snapshot.*independently of rating/);
});

test("also reports direct SDK Archive reads with an empty rejection fallback", () => {
  const direct = view.replace(
    "{ currentMatches as readGames } from './runtime.js'",
    "{ fetchPlayerMatchHistory as readGames } from '@randseed/game-sdk'",
  );
  assert.equal(scan(direct.replace("() => {}", "_error => []")).length, 1);
});

test("traces an awaited Archive page through an empty catch or array fallback", () => {
  const awaited = `
import { fetchPlayerMatchHistory as readGames } from '@randseed/game-sdk';
async function show() {
  try {
    const page = await readGames(scope);
    dashboard.patch({ history: normalize(page.items) });
  } catch (error) {
    return [];
  }
}`;
  assert.equal(scan(awaited).length, 1);
  assert.equal(scan(awaited.replace("return [];", "")).length, 1);
  assert.deepEqual(scan(awaited.replace("page.items", "unrelated.items")), []);
  assert.deepEqual(scan(awaited.replace("return [];", "throw error;")), []);
});

test("does not confuse real read errors, empty successful results, profiles or other SDK methods", () => {
  assert.deepEqual(scan(view.replace("() => {}", "error => this.patch({ historyError: error })")), []);
  assert.deepEqual(scan(view.replace(".catch(() => {});", ";")), []);
  assert.deepEqual(scan(view.replace("history: normalize(result.items)", "profile: normalize(result.items)")), []);
  assert.deepEqual(scan(view.replace("result.items", "result.other")), []);
  assert.deepEqual(scan(view, runtime.replace("fetchPlayerMatchHistory", "fetchGameLeaderboard")), []);
  assert.deepEqual(scan(view, runtime.replace("@randseed/game-sdk", "./localMock.js")), []);
  assert.deepEqual(scan(view, runtime.replace("return fetchRows", "consume(fetchRows")), []);
  assert.deepEqual(scan(view, runtime, "server/dashboard.ts"), []);
});
