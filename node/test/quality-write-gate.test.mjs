import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const GATE = "ROOM_WRITE_READ_UNVERIFIED";
const SOFT = "SOURCE_ROOM_READ_BUDGET_REVIEW";
const WRITER = `
export function hasPending(id: string) { return pendingWrites.has(id); }
export async function waitPendingWrite(id: string, budget: number): Promise<void> {
  if (!hasPending(id)) return;
  const job = inFlightPromises.get(id) ?? flushWrite(id);
  await withTimeout(job, budget);
}`;
const READER = `import { waitPendingWrite as awaitPendingWrite, hasPending as pending } from "./writer";
export async function load(id: string, budget: number) {
  const deadline = Date.now() + budget;
  await awaitPendingWrite(id, Math.min(budget, 100));
  // protection
  const remaining = deadline - Date.now();
  const record = await withTimeout(sdk.data.get(records, id), remaining);
  return record;
}`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-write-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, text) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  function git(...args) {
    const child = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  save("build/server.mjs", 'throw new Error("Source executed during inspection");');
  save("randseed.fullstack.json", JSON.stringify({
    backend: { runtime: "nodejs-24", entrypoint: "build/server.mjs" }, room: { allocationPolicy: "matchmaking" },
  }));
  save("server/writer.ts", WRITER);
  save("server/reader.ts", READER);
  return {
    save, reader: value => save("server/reader.ts", value), writer: value => save("server/writer.ts", value),
    commit() {
      git("add", "-A");
      git("-c", "user.name=Write Fixture", "-c", "user.email=write@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "--quiet", "-m", "Write fixture");
    },
    run(status, ...flags) {
      const result = spawnSync(process.execPath, [CLI, "preflight", "--json", ...flags],
        { cwd: root, encoding: "utf8", timeout: 20_000 });
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stdout);
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout);
    },
  };
}

function assertGate(report) {
  assert.equal(report.checks.find(check => check.code === GATE)?.status, "UNVERIFIED");
  const fixes = report.fixes.filter(fix => fix.code === SOFT);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].file, "server/reader.ts");
  assert.equal(fixes[0].line, 7);
  assert.match(fixes[0].action, /write is pending.*authoritative record.*stale revisions.*fresh intent.*never replay.*rerun/);
  assert.ok(!report.fixes.some(fix => fix.code === "REVIEW_CHECK"));
  const finding = report.findings.find(item => item.code === GATE);
  assert.equal(finding.category, "CODE_RISK");
  assert.equal(finding.priority, "P0");
  assert.equal(finding.blocking, true);
  assert.equal(finding.file, fixes[0].file);
  assert.equal(finding.line, fixes[0].line);
  assert.deepEqual(finding.checkIndexes.map(index => report.checks[index].code), [GATE]);
  assert.deepEqual(finding.fixIndexes.map(index => report.fixes[index]), fixes);
  assert.deepEqual(finding.verification.scenarios, ["cold-start"]);
  assert.ok(finding.verification.tools.some(tool => tool.includes("verifyWalletRecovery")));
  assert.match(finding.verification.acceptanceCriteria.join(" "), /stale revision.*a fresh authoritative read/);
}

test("both CLI modes require evidence until the identified pending writer is gated", BUILD, t => {
  const game = fixture(t);
  game.commit();
  assertGate(game.run(2, "--read-only"));
  const build = game.run(2);
  assertGate(build);
  assert.ok(build.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY"));
  game.reader(READER.replace("// protection", "if (!collectionDisabled() && pending(id)) return readFailed();") +
    '\nfunction readFailed() { return { status: "read_failed" }; }\n');
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
  game.commit();
  assert.equal(game.run(0).checks.some(check => check.code === GATE), false);
});

test("a failure comment or equal previously confirmed revision cannot establish a pending-write fence", t => {
  const game = fixture(t);
  game.reader(READER.replace("// protection", 'if (pending(id)) return pretendFailed();') +
    '\nfunction pretendFailed() { /* status: "read_failed" */ return { status: "cached" }; }\n');
  assertGate(game.run(2, "--read-only"));
  game.reader(READER.replace("return record;", "if (record.revision < last.get(id)?.revision) return null; return record;"));
  assertGate(game.run(2, "--read-only"));
  game.reader(READER.replace("await awaitPendingWrite(id", "const done = await awaitPendingWrite(id"));
  assertGate(game.run(2, "--read-only"));
});

test("different subjects, discarded read values and a definite wait stay advisory", t => {
  const game = fixture(t);
  for (const safe of [READER.replace("records, id", "records, otherId"), READER.replace("return record;", "return null;")]) {
    game.reader(safe);
    assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
  }
  game.reader(READER);
  game.writer(WRITER.replace("await withTimeout(job, budget);", "await job;"));
  assert.equal(game.run(0, "--read-only").checks.some(check => check.code === GATE), false);
});

test("source warning saturation keeps a diagnostic and failed scenarios retain precedence", BUILD, t => {
  const game = fixture(t);
  for (let i = 0; i < 42; i++) {
    game.save(`src/a${i}.ts`, 'import { RoomClient } from "@randseed/game-sdk";\nnew RoomClient({});\n');
  }
  game.save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: [], scenarios: ["version-build"] }));
  game.save("test/randseed/version-build.test.mjs", "export default ({assert}) => assert.equal(1, 2);\n");
  game.commit();
  assertGate(game.run(2, "--read-only"));
  const result = game.run(1);
  assertGate(result);
  assert.ok(result.checks.some(check => check.code === "QUALITY_SCENARIO_FAILED"));
});
