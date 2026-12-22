import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectSdk } from "../bin/quality-sdk.mjs";

const browser = "@randseed/game-sdk";
const server = "@randseed/server-sdk";
const sha = "a".repeat(40);
const git = `github:RandSeedOrg/RandseedSDK#${sha}`;
const resolvedGit = `git+ssh://git@github.com/RandSeedOrg/RandseedSDK.git#${sha}`;
const browserVersion = "2.1.0-rc.2";
const npm = { manager: "npm", frozen: true };

function fixture(t, dependencies = { [browser]: browserVersion, [server]: git }) {
  const root = mkdtempSync(join(tmpdir(), "randseed-pins-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = { name: "synthetic-game", dependencies };
  const lock = {
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { ...dependencies } },
      [`node_modules/${browser}`]: { version: browserVersion },
      [`node_modules/${server}`]: { version: "0.0.0-git", resolved: resolvedGit },
    },
  };
  function save() {
    writeFileSync(join(root, "package.json"), JSON.stringify(manifest, null, 2));
    writeFileSync(join(root, "package-lock.json"), JSON.stringify(lock, null, 2));
  }
  save();
  return {
    root, manifest, lock, save,
    inspect({ plan = npm, selected = true } = {}) {
      const report = { checks: [], fixes: [] };
      inspectSdk(root, plan, selected ? { capabilities: ["sdk"] } : null, report);
      return report;
    },
  };
}

test("verifies exact declared npm releases and normalized Git repository pins", t => {
  const game = fixture(t);
  game.lock.packages[""].dependencies[server] = resolvedGit;
  game.save();
  assert.deepEqual(game.inspect().checks.map(check => [check.group, check.status]), [["sdk", "PASS"]]);
  assert.deepEqual(game.inspect().fixes, []);
  delete game.manifest.dependencies[browser];
  delete game.lock.packages[""].dependencies[browser];
  delete game.lock.packages[`node_modules/${browser}`];
  game.manifest.dependencies[server] = `git+https://github.com/RandSeedOrg/RandseedSDK.git#${sha}`;
  game.lock.lockfileVersion = 2;
  game.save();
  assert.equal(game.inspect().checks[0].code, "SDK_PINS_MATCH");
});

test("direct lock drift is advisory and includes a fixed location and repair", t => {
  const game = fixture(t, { tooling: "^2.0.0" });
  delete game.lock.packages[""].dependencies.tooling;
  game.save();
  const { checks, fixes } = game.inspect({ selected: false });
  assert.deepEqual(checks, []);
  assert.equal(fixes.length, 1);
  assert.deepEqual([fixes[0].kind, fixes[0].code, fixes[0].file, fixes[0].field, fixes[0].line],
    ["warning", "NPM_ROOT_LOCK_DRIFT", "package.json", "dependencies", 3]);
  assert.match(fixes[0].action, /npm install --package-lock-only --ignore-scripts.*npm ci/);
});

test("rejects unsupported specs and never discloses dependency credentials or raw versions", t => {
  const badGit = `git+https://private-token@github.com/RandSeedOrg/RandseedSDK.git#${sha}`;
  const game = fixture(t, { [server]: badGit, [browser]: "^2.1.0" });
  const result = game.inspect();
  assert.equal(result.checks[0].status, "FAIL");
  assert.deepEqual(result.fixes.map(fix => [fix.code, fix.line]), [["SDK_PIN_REQUIRED", 5], ["SDK_PIN_REQUIRED", 4]]);
  assert.doesNotMatch(JSON.stringify(result), /private-token|\^2\.1\.0/);
  assert.deepEqual(game.inspect({ selected: false }).checks, []);
});

test("rejects nonmatching resolved and missing SDK lock entries", t => {
  const game = fixture(t);
  game.lock.packages[`node_modules/${server}`].resolved = resolvedGit.replace("RandSeedOrg", "other-org");
  delete game.lock.packages[`node_modules/${browser}`];
  game.save();
  const result = game.inspect();
  assert.equal(result.checks[0].status, "FAIL");
  assert.equal(result.fixes.filter(fix => fix.code === "SDK_LOCK_PIN_MISMATCH").length, 2);
  assert.doesNotMatch(JSON.stringify(result), /other-org/);
});

test("identifies the npm root field when its pin differs from the actual declaration", t => {
  const game = fixture(t);
  game.lock.packages[""].dependencies[browser] = "2.0.0";
  game.save();
  const { checks, fixes } = game.inspect();
  assert.equal(checks[0].status, "FAIL");
  const fix = fixes.find(item => item.code === "SDK_LOCK_PIN_MISMATCH");
  assert.equal(fix.field, `packages[""].dependencies.${browser}`);
  assert.equal(fix.line, 6);
});

test("selection without supported or available npm evidence cannot pass", t => {
  const game = fixture(t);
  writeFileSync(join(game.root, "pnpm-lock.yaml"), "");
  for (const plan of [{ manager: "pnpm", frozen: true }, { manager: "npm", frozen: false }]) {
    assert.equal(game.inspect({ plan }).checks[0].status, "UNVERIFIED");
    assert.deepEqual(game.inspect({ plan, selected: false }).fixes, []);
  }
  game.lock.lockfileVersion = 1;
  game.save();
  assert.equal(game.inspect().checks[0].status, "UNVERIFIED");
  const lockPath = join(game.root, "package-lock.json");
  writeFileSync(lockPath, '{"private-lock-value":');
  assert.equal(game.inspect().checks[0].status, "UNVERIFIED");
  assert.doesNotMatch(JSON.stringify(game.inspect()), /private-lock-value/);
  rmSync(lockPath);
  writeFileSync(join(game.root, "backup-lock.json"), JSON.stringify({ ...game.lock, lockfileVersion: 3 }));
  symlinkSync("backup-lock.json", lockPath);
  assert.equal(game.inspect().checks[0].status, "UNVERIFIED");
});

test("an opted-in project without an SDK declaration stays unverified", t => {
  const game = fixture(t, {});
  assert.equal(game.inspect().checks[0].status, "UNVERIFIED");
  assert.deepEqual(game.inspect({ selected: false }), { checks: [], fixes: [] });
});
