import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configFixes } from "../bin/deploy-fixes.mjs";
import { inspectPlan } from "../bin/deploy-plan.mjs";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "randseed-fixes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) writeFileSync(join(root, name), contents);
  const checks = [];
  const plan = inspectPlan(root, checks);
  return { root, plan, checks, fixes: (...results) => configFixes(root, plan, [...checks, ...results]) };
}

const build = { build: "node build.mjs" };
const json = value => JSON.stringify(value);
const fullStack = json({ backend: { runtime: "nodejs-24", entrypoint: "build/server.mjs" } });
const peerConflict = { code: "NPM_PEER_CONFLICT", status: "FAIL" };
const entryMissing = { code: "PACKAGE_ENTRYPOINT_MISSING", status: "FAIL" };

test("missing npm lockfile is guidance and confirmed npm conflict calls for refresh", t => {
  for (const files of [{}, { "bun.lock": "" }]) {
    const game = fixture(t, { "package.json": json({ scripts: build }), ...files });
    const [warning] = game.fixes();
    assert.equal(warning.kind, "warning");
    assert.equal(warning.code, "NPM_LOCKFILE_MISSING");
    assert.equal(warning.file, "package-lock.json");
    assert.match(warning.action, /npm install.*include it in the commit/);
    const fixes = game.fixes(peerConflict);
    assert.deepEqual(fixes.map(({ kind, code }) => [kind, code]), [["error", "NPM_LOCKFILE_REFRESH"]]);
  }
  const frozen = fixture(t, { "package.json": json({ scripts: build }), "package-lock.json": "{}" });
  assert.deepEqual(frozen.fixes(), []);
  assert.equal(frozen.fixes(peerConflict)[0].code, "NPM_LOCKFILE_REFRESH");
});

test("mixed supported lockfiles follow workflow precedence and preserve non-npm selection", t => {
  const game = fixture(t, {
    "package.json": json({ scripts: build }), "yarn.lock": "",
    "pnpm-lock.yaml": "", "package-lock.json": "{}", "bun.lock": "",
  });
  const fixes = game.fixes();
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].code, "MIXED_LOCKFILES");
  assert.equal(fixes[0].kind, "warning");
  assert.equal(fixes[0].file, "pnpm-lock.yaml");
  assert.match(fixes[0].current, /yarn.lock.*package-lock.json.*bun.lock/);
});

test("Room alias starts as a warning, becomes an error if packaging fails, and disappears on success", t => {
  const scripts = { ...build, "build:room": "private-script-value" };
  const source = json({ scripts });
  const game = fixture(t, {
    "package.json": source, "package-lock.json": "{}", "randseed.fullstack.json": fullStack,
  });
  const [warning] = game.fixes(peerConflict).filter(fix => fix.file === "package.json");
  assert.equal(warning.kind, "warning");
  assert.equal(warning.field, 'scripts["build:backend-bundle"]');
  assert.equal(warning.suggested, "npm run build:room");
  assert.match(warning.action, /if build:room produces the declared entrypoint/);
  assert.doesNotMatch(json(warning), /private-script-value/);
  const fixes = game.fixes(entryMissing);
  assert.deepEqual(fixes.map(({ kind, code }) => [kind, code]), [["error", "PACKAGE_ENTRYPOINT_MISSING"]]);
  assert.equal(fixes[0].suggested, "npm run build:room");
  assert.deepEqual(game.fixes({ status: "PASS", code: "PACKAGE_ARCHIVE_READY" }), []);
  assert.equal(readFileSync(join(game.root, "package.json"), "utf8"), source);
});

test("static games and unrelated, blank, or linked scripts do not receive an alias suggestion", t => {
  const pkg = { "package-lock.json": "{}" };
  const external = fixture(t, { "package.json": json({ scripts: { ...build, "build:room": "build" } }) });
  const cases = [
    { "package.json": json({ scripts: { ...build, "build:room": "build" } }) },
    { "randseed.fullstack.json": fullStack, "package.json": json({ scripts: { ...build, "build:other": "build" } }) },
    { "randseed.fullstack.json": fullStack, "package.json": json({ scripts: { ...build, "build:room": " " } }) },
    { "randseed.fullstack.json": fullStack, "package.json": json({ scripts: { ...build, "build:room": "build", "build:backend-bundle": "build" } }) },
  ];
  for (const files of cases) assert.deepEqual(fixture(t, { ...pkg, ...files }).fixes(), []);

  const linked = fixture(t, { ...pkg, "randseed.fullstack.json": fullStack, "index.html": "<head></head>" });
  symlinkSync(join(external.root, "package.json"), join(linked.root, "package.json"));
  assert.deepEqual(configFixes(linked.root, { ...linked.plan, manager: "npm", frozen: true }, []), []);
});

test("known checks target files and fields while unknown checks use fixed redacted guidance", t => {
  const game = fixture(t, {
    "randseed.fullstack.json": json({ backend: { runtime: "nodejs-24", entrypoint: "server.mjs", port: "secret-port" } }),
  });
  const fixes = game.fixes(
    { code: "WORKFLOW_VERSION_UNSUPPORTED", status: "UNVERIFIED", message: "secret-workflow" },
    { code: "secret-code", status: "FAIL", message: "secret-diagnostic" },
    { code: "secret-code-2", status: "UNVERIFIED", message: "secret-diagnostic" },
    { code: "PREREQUISITE_UNAVAILABLE", status: "UNVERIFIED" },
  );
  assert.deepEqual(fixes.map(({ kind, code }) => [kind, code]), [
    ["error", "BACKEND_PORT_INVALID"], ["warning", "WORKFLOW_VERSION_UNSUPPORTED"],
    ["error", "REVIEW_CHECK"], ["warning", "REVIEW_CHECK"],
  ]);
  assert.equal(fixes[0].file, "randseed.fullstack.json");
  assert.equal(fixes[0].field, "backend.port");
  assert.equal(fixes[0].required, "8080");
  assert.doesNotMatch(json(fixes), /secret-/);
});
