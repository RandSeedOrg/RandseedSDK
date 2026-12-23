import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyWalletRecovery } from "../../protocol/quality/wallet-recovery.mjs";

function fixtureDriver(defect) {
  const view = {
    verified: false, claimAttempts: [], appliedClaims: [], unrelatedEffects: 0,
    writeLane: "idle", durableBalance: 0, persistedAdjustments: [],
  };
  let pending = false;
  const deltas = [];
  const steps = {
    refresh({ outcome }) {
      view.verified = (!pending && outcome === "fresh" && defect !== "missed-recovery")
        || (pending && outcome === "stale" && defect === "stale-read");
      if (view.verified && defect === "auto-replay") steps.claim({ requestId: view.claimAttempts[0] });
    },
    claim({ requestId }) {
      view.claimAttempts.push(requestId);
      if (!view.verified) return { status: "rejected" };
      view.appliedClaims.push(requestId);
      return { status: "applied" };
    },
    unrelated() {
      view.unrelatedEffects++;
    },
    "hold-write"() {
      pending = true;
    },
    "acknowledge-write"() {
      pending = false;
    },
    "reset-adjustments"({ balance }) {
      view.durableBalance = balance;
      view.writeLane = "idle";
      view.persistedAdjustments.length = 0;
      deltas.length = 0;
    },
    adjust({ delta }) {
      deltas.push(delta);
    },
    flush() {
      if (view.writeLane === "pending" || !deltas.length) return;
      view.writeLane = "pending";
      const delta = deltas.splice(0).reduce((sum, amount) => sum + amount, 0);
      if (delta === 0 && defect === "stuck-net-zero") return;
      if (delta !== 0) {
        view.persistedAdjustments.push(delta);
        view.durableBalance += delta;
      }
      view.writeLane = "idle";
    },
  };
  return { run: step => steps[step.type](step), observe: () => structuredClone(view) };
}

test("wallet scenario checks freshness, explicit new intent and net-zero lane recovery", async () => {
  await assert.doesNotReject(verifyWalletRecovery({ assert }, fixtureDriver()));
});

for (const [defect, message] of [
  ["stale-read", /stale read cannot authorize/],
  ["missed-recovery", /fresh authoritative read.*unlocks/],
  ["auto-replay", /Recovery must not resend/],
  ["stuck-net-zero", /net-zero delta must release/],
]) {
  test("wallet recovery detects " + defect, async () => {
    await assert.rejects(verifyWalletRecovery({ assert }, fixtureDriver(defect)), message);
  });
}

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const buildOnly = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };

function project(t, defect) {
  const root = mkdtempSync(join(tmpdir(), "randseed-cold-wallet-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(file, text) {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write("index.html", "<!doctype html><html><head><title>Cold-start fixture</title></head><body></body></html>");
  write("randseed.quality.json", '{"version":1,"capabilities":["persistence"],"scenarios":["cold-start"]}');
  write("game.mjs", `export const fixtureDriver = ${fixtureDriver.toString()};`);
  copyFileSync(new URL("../../protocol/quality/wallet-recovery.mjs", import.meta.url), join(root, "wallet-recovery.mjs"));
  write("test/randseed/cold-start.test.mjs", `
    import { verifyWalletRecovery } from "../../wallet-recovery.mjs";
    import { fixtureDriver } from "../../game.mjs";
    export default async ctx => verifyWalletRecovery(ctx, fixtureDriver(${JSON.stringify(defect)}));
  `);
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "--quiet");
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "-qm", "Synthetic cold-start fixture");
  return root;
}

for (const [defect, exit, code] of [
  [null, 0, "QUALITY_SCENARIO_PASSED"],
  ["stuck-net-zero", 1, "QUALITY_SCENARIO_FAILED"],
  ["stale-read", 1, "QUALITY_SCENARIO_FAILED"],
  ["auto-replay", 1, "QUALITY_SCENARIO_FAILED"],
]) {
  test("default preflight runs the bound cold-start scenario for " + (defect ?? "healthy recovery"), buildOnly, t => {
    const cwd = project(t, defect);
    const result = spawnSync(process.execPath, [cli, "preflight", "--json"], { cwd, encoding: "utf8" });
    assert.equal(result.stderr, "");
    assert.equal(result.status, exit, result.stdout);
    const report = JSON.parse(result.stdout);
    const coldStart = report.checks.find(check => check.group === "cold-start");
    assert.equal(coldStart.code, code);
    assert.ok(coldStart.assertions > 0);
    if (exit === 1) {
      const fix = report.fixes.find(finding => finding.code === code);
      assert.match(fix.action, /fresh read after write acknowledgment.*release net-zero.*without replay/);
      assert.match(fix.action, /HTTP 202 as queued.*receipt to the action ID.*rejected actions have no effects.*unrelated actions still work/);
    }
    assert.doesNotMatch(result.stdout, /fixture-wallet-unavailable|fixture-wallet-recovered/);
  });
}
