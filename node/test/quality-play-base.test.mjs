import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";
import { buildFindings } from "../bin/report-findings.mjs";
import { guidanceFor } from "../bin/report-guidance.mjs";

const IMPORT = 'import { RoomClient as Room, fetchMatchReplay as replay } from "@randseed/game-sdk";\n';
const MISMATCH = "SOURCE_PLAY_BASE_URL_MISMATCH";
const UNVERIFIED = "SOURCE_PLAY_BASE_URL_UNVERIFIED";
const SOURCE = "src/play.ts";

function inspect(t, source) {
  const root = mkdtempSync(join(tmpdir(), "randseed-play-base-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, SOURCE), source);
  const report = { scope: "inspect", checks: [], fixes: [] };
  inspectSource(root, { frontend: "dist" }, report);
  return report;
}

function checks(report) {
  return report.checks.filter(item => item.code === MISMATCH || item.code === UNVERIFIED);
}

test("same-origin game roots are checked for the official Room and Archive APIs", t => {
  const source = IMPORT + [
    'const base = "https://testcreator.randseed.org/hidden/";',
    'new Room({ baseUrl: base, observationProtocol: 2 });',
    'replay({ ["baseUrl"]: "https://dev.randseed.org/hidden/" });',
    'new Room({ baseUrl: "./", observationProtocol: 2 });',
    'replay({ baseUrl: undefined });',
    'new Room({ observationProtocol: 2 });',
    'const config = { baseUrl: "https://dev.randseed.org/hidden/" };',
    'fetch(config.baseUrl);',
    'new ArchiveClient({ baseUrl: "https://testcreator.randseed.org/hidden/" });',
    'new Room({ baseUrl: new URL("./", location.href).href, observationProtocol: 2 });',
    'replay({ baseUrl: new URL("./", window.location.href).href });',
  ].join("\n");
  const report = inspect(t, source);
  assert.deepEqual(checks(report).map(({ code, status, file, line, field }) => [code, status, file, line, field]), [
    [MISMATCH, "FAIL", SOURCE, 3, "baseUrl"],
    [MISMATCH, "FAIL", SOURCE, 4, "baseUrl"],
  ]);
  assert.doesNotMatch(JSON.stringify(report), /randseed\.org|\/hidden\//);
  const findings = buildFindings(report).filter(item => item.code === MISMATCH);
  assert.equal(findings.length, 2);
  for (const item of findings) {
    assert.deepEqual([item.category, item.priority, item.blocking, item.field], ["CODE_RISK", "P0", true, "baseUrl"]);
    assert.equal(item.fixIndexes.length, 1);
    const guidance = guidanceFor(item, report);
    assert.match(guidance.repairSteps[0], /baseUrl: "\.\/"/);
    assert.match(guidance.verification.acceptanceCriteria[0], /authorized Preview.*deployed game path/);
  }
});

test("effective Play bases preserve property ordering and report paths the scan cannot verify", t => {
  const source = 'import * as sdk from "@randseed/game-sdk";\n' + [
    'sdk.fetchPlayerMatchHistory({ baseUrl: host });',
    'sdk.fetchPlayerMatchHistory({ baseUrl: "/" });',
    'sdk.fetchPlayerMatchHistory({ baseUrl: "https://x-m5qw2zi-test.randseedplay.com/" });',
    'sdk.fetchPlayerMatchHistory({ baseUrl: "https://dev.randseed.org/", ...options });',
    'sdk.fetchPlayerMatchHistory({ ...options, baseUrl: "https://example.invalid/?q=1" });',
    'sdk.fetchPlayerMatchHistory({ baseUrl: "missing-trailing-slash" });',
    'sdk.fetchPlayerMatchHistory({ baseUrl: "https://dev.randseed.org/", baseUrl: undefined });',
    'sdk.fetchPlayerMatchHistory({ ...{ baseUrl: "https://dev.randseed.org/" }, baseUrl: "./" });',
    'function other(sdk) { return sdk.fetchPlayerMatchHistory({ baseUrl: "https://dev.randseed.org/" }); }',
    'function local(location) { return sdk.fetchPlayerMatchHistory({ baseUrl: new URL("./", location.href).href }); }',
  ].join("\n");
  const report = inspect(t, source);
  const sites = checks(report).map(({ line, code }) => [line, code]).sort(([a], [b]) => a - b);
  assert.deepEqual(sites, [
    [2, UNVERIFIED], [3, UNVERIFIED], [4, UNVERIFIED], [5, UNVERIFIED],
    [6, MISMATCH], [7, MISMATCH], [11, UNVERIFIED],
  ]);
});
