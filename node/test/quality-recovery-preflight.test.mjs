import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const HELPER = new URL("../../protocol/quality/data-dependency-recovery.mjs", import.meta.url);
const DATA = "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED";
const RECEIPT = "SOURCE_ROOM_SCENARIO_RECEIPT_UNVERIFIED";
const buildOnly = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };

const WALLET = `import { PlatformClient } from "@randseed/server-sdk";
const client = new PlatformClient();
const EXPIRED = Symbol();
async function wait(read, budget) {
  return await Promise.race([read, new Promise(resolve => {
    setTimeout(() => resolve(EXPIRED), budget);
  })]);
}
export async function readWallet(key) {
  const result = await wait(client.data.get("wallet", key), 1200);
  if (result !== EXPIRED) { return result; }
  return { status: "read_failed" };
}
export async function tick(state, key) {
  const loaded = await readWallet(key);
  if (loaded.status === "read_failed") { state.walletReady = false; }
}
`;
const LEGACY_SCENARIO = `export default async ({assert}) => {
  const game = { tick: async () => ({ actionResults: [] }) };
  async function submit(id) {
    const tick = await game.tick();
    const receipt = tick.actionResults.find(result => result.actionId === id);
    return { status: receipt?.status ?? "rejected" };
  }
  const recoveryEvidence = "verified";
  assert.equal(recoveryEvidence, "verified");
  assert.equal((await submit("synthetic-refill")).status, "rejected");
};
`;

function createServerWallet(read) {
  let scope;
  let revision = null;
  let guard = null;
  return {
    open(request) {
      scope = request.scope;
      revision = null;
      guard = null;
      read(request, current => {
        if (scope !== request.scope || current < request.minRevision) return;
        revision = current;
        guard = "guard-" + current;
      });
    },
    snapshot: () => ({ scope, verified: guard !== null, revision, guard }),
  };
}

function createActionExecutor(transport, readGuard, acceptUnrelated = false) {
  let pendingId = null;
  let effects = 0;
  return {
    submit(intentId) {
      const actionGuard = readGuard();
      if (!actionGuard) return;
      const reply = transport.send({ action: "join_seat", actionGuard, intentId });
      if (reply.status === 202) pendingId = reply.actionId;
    },
    receipt({ id, status }) {
      if (pendingId === null || (id !== pendingId && !acceptUnrelated)) return;
      pendingId = null;
      if (status === "applied") effects++;
    },
    observe: () => ({ pendingId, effects }),
  };
}

function gameDriver(check, acceptUnrelated = false) {
  const outbox = [];
  const reads = [];
  let clock = 0;
  let maxReadFlights = 0;
  let unrelatedEffects = 0;
  const transport = {
    request(request, done) {
      reads.push({ ...request, due: clock + request.delayMs, done });
      maxReadFlights = Math.max(maxReadFlights, reads.filter(read => read.scope === request.scope).length);
    },
    advance(ms) {
      clock += ms;
      for (const entry of reads.filter(read => read.due <= clock)) {
        reads.splice(reads.indexOf(entry), 1);
        entry.done(entry.revision);
      }
    },
    send(payload) {
      check.equal(payload.action, "join_seat");
      check.equal(payload.actionGuard, server.snapshot().guard);
      const actionId = "wire-" + outbox.length;
      check.ok(actionId !== payload.intentId);
      outbox.push({ actionId, payload });
      return { status: 202, actionId };
    },
  };
  const server = createServerWallet(transport.request);
  const browser = createActionExecutor(transport, () => server.snapshot().guard, acceptUnrelated);
  const actions = {
    open: server.open, advance: step => transport.advance(step.ms), submit: step => browser.submit(step.id),
    receipt: browser.receipt, unrelated: () => { unrelatedEffects++; },
  };
  return {
    run: step => actions[step.type](step),
    observe: () => ({
      ...server.snapshot(), ...browser.observe(), guardReady: Boolean(server.snapshot().guard),
      maxReadFlights, unrelatedEffects,
      dispatchedIds: outbox.map(item => item.actionId),
    }),
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-data-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(file, value) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  }
  function git(...args) {
    const child = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, encoding: "utf8" });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<html><head></head><body></body></html>");
  save("build/server.mjs", "export {};");
  save("randseed.fullstack.json", { backend: { runtime: "nodejs-24", entrypoint: "server.mjs" },
    room: { allocationPolicy: "matchmaking" } });
  save("randseed.quality.json", { version: 1, capabilities: ["persistence"], scenarios: ["cold-start"] });
  save("server/wallet.mjs", WALLET);
  save("test/randseed/cold-start.test.mjs", LEGACY_SCENARIO);
  copyFileSync(HELPER, join(root, "test/randseed/helper.mjs"));
  function run(exit, ...flags) {
    const child = spawnSync(process.execPath, [CLI, "preflight", ...flags],
      { cwd: root, encoding: "utf8", timeout: 20_000 });
    assert.ifError(child.error);
    assert.equal(child.status, exit, child.stdout);
    assert.equal(child.stderr, "");
    return flags.includes("--json") ? JSON.parse(child.stdout) : child.stdout;
  }
  return { save, run, commit() { git("add", "-A"); git("commit", "-qm", "Trusted recovery fixture"); } };
}

function hasCheck(report, code, status) {
  assert.ok(report.checks.some(check => check.code === code && check.status === status), code);
}

function verifyLinked(report, code, file) {
  const finding = report.findings.find(item => item.code === code);
  assert.equal(finding.category, "CODE_RISK");
  assert.equal(finding.blocking, true);
  assert.equal(finding.priority, "P0");
  assert.equal(finding.file, file);
  assert.ok(finding.line > 0);
  const [check] = finding.checkIndexes.map(index => report.checks[index]);
  const [fix] = finding.fixIndexes.map(index => report.fixes[index]);
  assert.deepEqual([check.code, check.status, check.file, check.line], [code, "UNVERIFIED", fix.file, fix.line]);
  assert.equal(fix.file, file);
  assert.ok(finding.verification.scenarios.includes("cold-start"));
}

function repair(fixture, acceptUnrelated = false) {
  const backend = "export " + createServerWallet.toString();
  fixture.save("server/wallet.mjs", backend);
  fixture.save("build/server.mjs", backend);
  fixture.save("dist/index.html", '<html><head><script type="module" src="./actions.mjs"></script></head><body></body></html>');
  fixture.save("dist/actions.mjs", "export " + createActionExecutor.toString());
  fixture.save("test/randseed/driver.mjs", 'import { createServerWallet } from "../../build/server.mjs";\n' +
    'import { createActionExecutor } from "../../dist/actions.mjs";\nexport ' + gameDriver.toString());
  fixture.save("test/randseed/cold-start.test.mjs", `
    import { verifyDataDependencyRecovery } from "./helper.mjs";
    import { gameDriver } from "./driver.mjs";
    export default ctx => verifyDataDependencyRecovery(ctx, () => gameDriver(ctx.assert, ${acceptUnrelated}));
  `);
  fixture.commit();
}

test("a counted pass cannot replace source evidence, and a restored real driver clears findings", buildOnly, t => {
  const game = fixture(t);
  game.commit();
  const legacy = game.run(2, "--json");
  hasCheck(legacy, "PACKAGE_ARCHIVE_READY", "PASS");
  hasCheck(legacy, "QUALITY_SCENARIO_PASSED", "PASS");
  verifyLinked(legacy, DATA, "server/wallet.mjs");
  verifyLinked(legacy, RECEIPT, "test/randseed/cold-start.test.mjs");
  assert.match(game.run(2), /SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED[\s\S]*2300 ms/);
  const inspection = game.run(2, "--read-only", "--json");
  verifyLinked(inspection, DATA, "server/wallet.mjs");
  verifyLinked(inspection, RECEIPT, "test/randseed/cold-start.test.mjs");
  assert.equal(inspection.checks.some(check => check.code === "QUALITY_SCENARIO_PASSED"), false);

  repair(game);
  const fixed = game.run(0, "--json");
  hasCheck(fixed, "QUALITY_SCENARIO_PASSED", "PASS");
  assert.ok(fixed.checks.find(check => check.code === "QUALITY_SCENARIO_PASSED").assertions > 30);
  assert.equal(fixed.findings.some(item => item.code === DATA || item.code === RECEIPT), false);

  repair(game, true);
  hasCheck(game.run(1, "--json"), "QUALITY_SCENARIO_FAILED", "FAIL");
});
