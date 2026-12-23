import assert from "node:assert/strict";
import { test } from "node:test";
import { resultCoverage } from "../bin/quality-result-source.mjs";

function snapshot(file, source) {
  const code = source.replace(/(["'])(?:\\.|(?!\1)[^\\\r\n])*\1|\/\/[^\r\n]*/g, text => " ".repeat(text.length));
  return { file, source, code, lineCount: source.split("\n").length };
}

const runner = `
import { buildDuel as emitFinal } from './scoring';
import { automation as makeRival } from './seats.js';
const module = {
  init() {
    const right = makeRival();
    return { seats: { right } };
  },
  tick(data) {
    let resultUnits;
    if (data.done) resultUnits = emitFinal(data);
    return { state: data, ...(resultUnits ? { resultUnits } : {}) };
  },
};`;
const seats = `
export function automation() {
  return { playerId: runtimeGenerated, kind: 'bot' };
}`;
const scorer = `
export function buildDuel(round) {
  const participants = colors.flatMap(color => {
    const entry = round.seats[color];
    if (seen.has(entry.playerId)) return [];
    seen.add(entry.playerId);
    return [{ playerId: entry.playerId }];
  });
  return [{ unitType: 'duel', eventId: round.id, participants }];
}`;
const context = { serverSource: file => file.startsWith("server/") };

function scan(main = runner, builder = scorer, rival = seats) {
  return resultCoverage([
    snapshot("server/runner.ts", main),
    snapshot("server/scoring.ts", builder),
    snapshot("server/seats.ts", rival),
  ], context);
}

test("traces an emitted Result Unit through a named builder with a synthetic seat", () => {
  const findings = scan();
  assert.equal(findings.length, 1);
  const [finding] = findings;
  assert.equal(finding.code, "SOURCE_ROOM_RESULT_ROSTER");
  assert.equal(finding.snapshot.file, "server/scoring.ts");
  assert.match(finding.snapshot.source.slice(finding.index), /^const entry = round.seats/);
  assert.equal(finding.field, "resultUnits.participants");
  assert.doesNotMatch(finding.reason + finding.action, /runtimeGenerated|automation/);
});

test("preserves result evidence for a metric check that leaves synthetic participants admitted", () => {
  assert.equal(scan(runner, scorer.replace("seen.add", "if (entry.kind === 'bot') count += 1; seen.add")).length, 1);
});

test("does not report humans-only or roster-verified participant projection", () => {
  assert.deepEqual(scan(runner, scorer.replace("if (seen", "if (entry.kind !== 'human') return []; if (seen")), []);
  assert.deepEqual(scan(runner, scorer.replace("if (seen", "if (!rosterIds.has(entry.playerId)) return []; if (seen")), []);
  assert.deepEqual(scan(runner, scorer, seats.replace("'bot'", "'human'")), []);
});

test("does not treat a summary, a disconnected builder or browser-only lookalike as result submission", () => {
  assert.deepEqual(scan(runner.replace("{ resultUnits }", "{ summary: resultUnits }")), []);
  assert.deepEqual(scan(runner.replace("resultUnits = emitFinal(data)", "resultUnits = []")), []);
  assert.deepEqual(resultCoverage([snapshot("src/ui/sample.ts", runner)], context), []);
  assert.deepEqual(scan(runner.replace("  tick(", "  onPlayerJoin(")), []);
  assert.deepEqual(scan(runner, scorer.replace("participants }", "summary: participants }")), []);
});
