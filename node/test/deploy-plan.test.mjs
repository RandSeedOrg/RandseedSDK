import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectPlan } from "../bin/deploy-plan.mjs";

const FULLSTACK = { backend: { runtime: "nodejs-22", entrypoint: "server.mjs" } };
const BUILD = { scripts: { build: "vite build" } };

function fixture(t, files = {}, staticDir) {
  const root = mkdtempSync(join(tmpdir(), "randseed-plan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, contents] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof contents === "string" ? contents : JSON.stringify(contents));
  }
  return {
    root,
    inspect() {
      const checks = [];
      const plan = inspectPlan(root, checks, staticDir);
      assert.equal(checks.length, 1);
      assert.equal(checks[0].stage, "config");
      return [plan, checks[0]];
    },
  };
}

test("package manager follows workflow v19 precedence and flags mixed lockfiles", t => {
  const allLocks = ["pnpm-lock.yaml", "yarn.lock", "package-lock.json"];
  const expectations = ["pnpm", "yarn", "npm"];
  for (const [index, manager] of expectations.entries()) {
    const files = Object.fromEntries(allLocks.slice(index).map(lock => [lock, ""]));
    const [plan, check] = fixture(t, { "package.json": BUILD, ...files }).inspect();
    assert.deepEqual(plan, { manager, frozen: true, frontend: "dist", backend: null, hook: false, cargo: false });
    assert.equal(check.status, "PASS");
    assert.equal(check.message.includes("Multiple lockfiles"), index < 2);
    assert.match(check.message, /^Static game\./);
    assert.match(check.message, manager === "npm" ? /npm ci/ : /install --frozen-lockfile/);
  }
});

test("a Bun-only lockfile uses npm install with a migration hint", t => {
  for (const lock of ["bun.lock", "bun.lockb"]) {
    const [plan, check] = fixture(t, { "package.json": BUILD, [lock]: "" }).inspect();
    assert.equal(plan.manager, "npm");
    assert.equal(plan.frozen, false);
    assert.match(check.message, /npm install.*Bun lockfile.*package-lock.json/);
  }
  const [plan, check] = fixture(t, { "package.json": BUILD }).inspect();
  assert.equal(plan.frozen, false);
  assert.doesNotMatch(check.message, /lockfile/);
});

test("static mode accepts staged output or a root index and requires one", t => {
  const [staged] = fixture(t, { "site/web/index.html": "staged" }, "site/web").inspect();
  const [root] = fixture(t, { "index.html": "root" }, "site/web").inspect();
  for (const plan of [staged, root]) {
    assert.deepEqual(plan, { manager: null, frozen: false, frontend: "site/web", backend: null, hook: false, cargo: false });
  }
  const [missing, check] = fixture(t).inspect();
  assert.equal(missing, null);
  assert.equal(check.code, "STATIC_INDEX_MISSING");
});

test("full-stack aliases, backend hook and Cargo are selected from v19 inputs", t => {
  for (const alias of ["assetsPath", "output_dir", "buildDir"]) {
    const [plan, check] = fixture(t, {
      "randseed.fullstack.json": { ...FULLSTACK, frontend: { [alias]: "app/site" } },
      "package.json": { scripts: { ...BUILD.scripts, "build:room": "secret-script" } },
    }, "ignored").inspect();
    assert.deepEqual(plan.backend, { ...FULLSTACK.backend, port: 8080, allocationPolicy: "open" });
    assert.equal(plan.frontend, "app/site");
    assert.equal(plan.hook, false);
    assert.match(check.message, /^Full-stack game\./);
    assert.match(check.message, /alias build:room as build:backend-bundle/);
    assert.doesNotMatch(check.message, /secret-script/);
  }
  const [rust] = fixture(t, {
    "randseed.fullstack.json": { backend: { runtime: " Rust ", entrypoint: "game" } },
    "package.json": { scripts: { ...BUILD.scripts, "build:backend-bundle": "cargo build" } },
    "Cargo.toml": "",
  }).inspect();
  assert.equal(rust.backend.runtime, "rust");
  assert.equal(rust.backend.allocationPolicy, "open");
  assert.equal(rust.hook, true);
  assert.equal(rust.cargo, true);
});

test("v19 full-stack plans select the effective Room allocation policy", t => {
  for (const [room, expected] of [
    [{}, "open"], [{ allocationPolicy: "open" }, "open"], [{ allocationPolicy: "matchmaking" }, "matchmaking"],
  ]) {
    const [plan] = fixture(t, {
      "randseed.fullstack.json": { ...FULLSTACK, room },
      "package.json": BUILD,
    }).inspect();
    assert.equal(plan.backend.allocationPolicy, expected);
  }
});

test("configuration failures redact file contents and invalid values", t => {
  const cases = [
    ["CONFIG_JSON_INVALID", { "package.json": "{ private-secret" }],
    ["CONFIG_JSON_INVALID", { "randseed.fullstack.json": "null" }],
    ["BUILD_SCRIPT_MISSING", { "package.json": {} }],
    ["FRONTEND_PATH_INVALID", { frontend: { assetsPath: "../../private-secret" } }],
    ["FRONTEND_PATH_INVALID", { frontend: { buildDir: 123 } }],
    ["BACKEND_RUNTIME_INVALID", { backend: { ...FULLSTACK.backend, dockerfile: "private-secret" } }],
    ["BACKEND_RUNTIME_INVALID", { backend: { ...FULLSTACK.backend, runtime: "private-secret" } }],
    ["BACKEND_ENTRYPOINT_INVALID", { backend: { ...FULLSTACK.backend, entrypoint: "../private-secret" } }],
    ["BACKEND_PORT_INVALID", { backend: { ...FULLSTACK.backend, port: "8080" } }],
    ["BACKEND_NETWORK_INVALID", { runtime: { enableInternet: true } }],
    ["BACKEND_SPEC_INVALID", { runtime: { inactivityTimeoutSeconds: 21601 } }],
    ["BACKEND_SPEC_INVALID", { runtime: { tier: "private-secret" } }],
    ["ROOM_POLICY_INVALID", { room: { allocationPolicy: "private-secret" } }],
    ["ROOM_POLICY_INVALID", { room: { privateSecret: true } }],
  ];
  for (const [code, input] of cases) {
    const files = Object.keys(input).some(key => key.endsWith(".json")) ?
      input : { "randseed.fullstack.json": { ...FULLSTACK, ...input } };
    const [plan, check] = fixture(t, { "package.json": BUILD, ...files }).inspect();
    assert.equal(plan, null, code);
    assert.equal(check.status, "FAIL");
    assert.equal(check.code, code);
    assert.doesNotMatch(check.message, /private-secret/);
  }
});

test("inspection refuses symbolic links in configuration and nested outputs", t => {
  const external = fixture(t, { "index.html": "external", "manifest.json": FULLSTACK });
  const config = fixture(t);
  symlinkSync(join(external.root, "manifest.json"), join(config.root, "randseed.fullstack.json"));
  assert.equal(config.inspect()[1].code, "CONFIG_PATH_INVALID");
  const output = fixture(t, { "index.html": "local" }, "nested/site");
  symlinkSync(external.root, join(output.root, "nested"), "junction");
  assert.equal(output.inspect()[1].code, "CONFIG_PATH_INVALID");
});

test("scripts using the workflow's custom archive path are unverified", t => {
  const [plan, check] = fixture(t, { "package.json": { scripts: { build: "tar -czf /tmp/randseed-backend-package.tar.gz build/" } } }).inspect();
  assert.equal(plan, null);
  assert.equal(check.status, "UNVERIFIED");
  assert.equal(check.code, "CUSTOM_PACKAGE_UNSUPPORTED");
});
