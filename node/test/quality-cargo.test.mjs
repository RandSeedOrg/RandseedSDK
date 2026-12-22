import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectCargo } from "../bin/quality-cargo.mjs";
import { inspectSdk } from "../bin/quality-sdk.mjs";

const repo = "https://github.com/RandSeedOrg/RandseedSDK.git";
const sha = "a".repeat(40);
const name = "randseed-game-sdk";

function manifest(extra = "") {
  return `[dependencies]\n${name} = { git = "${repo}"${extra} }\n`;
}

function lock(query = "", commit = sha, origin = repo) {
  return `version = 4\n\n[[package]]\nname = "${name}"\nversion = "0.1.0"\nsource = "git+${origin}${query}#${commit}"\ndependencies = [\n "serde", # ignored\n]\n`;
}

function inspect(cargoManifest, cargoLock, members = {}) {
  const files = { "Cargo.toml": cargoManifest, "Cargo.lock": cargoLock, ...members };
  const report = { fixes: [] };
  const outcome = inspectCargo("", (_, path) => files[path], report);
  return { outcome, fixes: report.fixes };
}

test("Cargo checks an official default, main branch, or exact reviewed commit", () => {
  const cases = [
    [manifest(), lock()],
    [manifest(', branch = "main"'), lock("?branch=main")],
    [manifest(`, rev = "${sha}"`), lock(`?rev=${sha}`)],
    [`[dependencies."${name}"]\n git = '${repo}' # comment\n`, lock().replace("version = 4", "version = 3")],
  ];
  for (const [source, locked] of cases) {
    assert.deepEqual(inspect(source, locked), { outcome: "PASS", fixes: [] });
  }
});

test("Cargo rejects a definite source or exact revision contradiction without leaking input", () => {
  for (const value of [
    lock("?branch=main"), lock("", sha, "https://private-token@github.com/Other/Repo"),
    "version = 4\n", lock().replace(name, "different-sdk"),
  ]) {
    const { outcome, fixes } = inspect(manifest(), value);
    assert.equal(outcome, "FAIL");
    assert.equal(fixes[0].code, "SDK_LOCK_PIN_MISMATCH");
    assert.equal(fixes[0].file, "Cargo.lock");
    assert.doesNotMatch(JSON.stringify(fixes), /private-token|Other/);
  }
  assert.equal(inspect(manifest(`, rev = "${sha}"`), lock(`?rev=${sha}`, "b".repeat(40))).outcome, "FAIL");
});

test("unsupported, malformed or multiple Cargo sources cannot pass", () => {
  for (const value of [undefined, null, lock().replace("version = 4", "version = 2"), lock() + lock().slice(12),
    "version = 4\nthis is not a lock entry"]) {
    assert.equal(inspect(manifest(), value).outcome, "UNVERIFIED");
  }
  for (const value of [
    null, `[dependencies]\n${name} = { path = "../sdk" }`,
    `[dependencies]\n${name} = "0.1"`,
    `[dependencies]\nrenamed = { package = "${name}", git = "${repo}" }`,
    `[dependencies]\n${name} = { git = "${repo}", branch = "dev" }`,
    `[[dependencies.${name}]]\ngit = "${repo}"`,
    `[package]\ndescription = """\n${manifest()}\n"""`,
    manifest() + manifest(),
    manifest() + `[patch.crates-io]\n${name} = { path = "../patched" }\n`,
  ]) {
    assert.equal(inspect(value, lock()).outcome, "UNVERIFIED");
  }
});

test("the Cargo check excludes comments, descriptions, and stale lock entries", () => {
  assert.deepEqual(inspect(undefined, lock()), { outcome: null, fixes: [] });
  const source = `[package]\ndescription = "Uses ${name}"\n[dependencies]\n# ${name} = { git = "${repo}" }\n`;
  assert.deepEqual(inspect(source, lock()), { outcome: null, fixes: [] });
});

function project(t, { browser = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "randseed-cargo-evidence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => writeFileSync(join(root, path), value);
  write("Cargo.toml", manifest());
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write("index.html", "<html><head></head></html>");
  if (browser) {
    const browserName = "@randseed/game-sdk";
    const dependencies = { [browserName]: "1.0.0" };
    write("package.json", JSON.stringify({ dependencies, scripts: { build: "exit 72" } }));
    const packages = { "": { dependencies }, [`node_modules/${browserName}`]: { version: "1.0.0" } };
    write("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages }));
  }
  return { root, write };
}

function sdkReport(root, selected = true) {
  const report = { checks: [], fixes: [] };
  inspectSdk(root, { manager: "npm", frozen: true }, selected ? { capabilities: ["sdk"] } : null, report);
  return report;
}

test("mixed browser and Rust evidence fails closed when one lock is missing or contradictory", t => {
  const game = project(t, { browser: true });
  assert.equal(sdkReport(game.root).checks[0].status, "UNVERIFIED");
  assert.deepEqual(sdkReport(game.root, false).checks, []);
  assert.equal(sdkReport(game.root, false).fixes[0].file, "Cargo.lock");
  game.write("Cargo.lock", lock("?branch=main"));
  assert.equal(sdkReport(game.root).checks[0].status, "FAIL");
  game.write("Cargo.lock", lock());
  assert.equal(sdkReport(game.root).checks[0].status, "PASS");
  rmSync(join(game.root, "Cargo.lock"));
  game.write("other-lock", lock());
  symlinkSync("other-lock", join(game.root, "Cargo.lock"));
  assert.equal(sdkReport(game.root).checks[0].status, "UNVERIFIED");
});

test("CLI inspection includes actual Cargo lock findings without modifying files", t => {
  const game = project(t);
  game.write("Cargo.lock", lock());
  mkdirSync(join(game.root, "test", "randseed"), { recursive: true });
  game.write("test/randseed/version-build.test.mjs", "throw new Error('must not run');\n");
  game.write("randseed.quality.json", JSON.stringify({ version: 1, capabilities: ["sdk"], scenarios: ["version-build"] }));
  const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "preflight", "--read-only", "--json"],
    { cwd: game.root, encoding: "utf8" });
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.ok(report.checks.some(check => check.group === "sdk" && check.code === "SDK_PINS_MATCH"));
  assert.ok(report.checks.some(check => check.code === "QUALITY_SCENARIO_NOT_RUN"));
  assert.equal(readFileSync(join(game.root, "Cargo.lock"), "utf8"), lock());
});

function workspace(paths = '"crates/game", "tools"') {
  return `[workspace]\nmembers = [${paths}]\nresolver = "2"\n[workspace.dependencies]\n${name} = { git = "${repo}", branch = "main" }\n`;
}

function member(dependency = `${name}.workspace = true`, packageName = "game") {
  return `[package]\nname = "${packageName}"\nversion = "0.1.0"\n[dependencies]\n${dependency}\n`;
}

test("Cargo verifies an official workspace SDK used by a listed member", () => {
  const cases = [member(), member(`${name} = { workspace = true }`),
    member("") + `[dependencies.${name}]\nworkspace = true\n`];
  for (const source of cases) {
    const members = { "crates/game/Cargo.toml": source, "tools/Cargo.toml": member("serde = \"1\"", "tools") };
    assert.deepEqual(inspect(workspace(), lock("?branch=main"), members), { outcome: "PASS", fixes: [] });
    assert.equal(inspect(workspace(), lock(), members).outcome, "FAIL");
  }
});

test("an unused workspace declaration and stale SDK lock entry are not verified", () => {
  const members = { "crates/game/Cargo.toml": member("serde = \"1\"") };
  assert.deepEqual(inspect(workspace('"crates/game"'), lock("?branch=main"), members), { outcome: null, fixes: [] });
});

test("scope ambiguity never proves workspace lock consistency", () => {
  for (const paths of ['"crates/*"', '"../game"', '"/game"', '"crates/game", "crates/game"']) {
    assert.equal(inspect(workspace(paths), lock("?branch=main")).outcome, "UNVERIFIED");
  }
  const source = workspace('"crates/game"');
  assert.equal(inspect(source, lock("?branch=main")).outcome, "UNVERIFIED");
  for (const value of [
    member(`alias = { package = "${name}", workspace = true }`),
    member(`alias.package = "${name}"\nalias.workspace = true`),
    member(`${name} = { git = "${repo}" }`),
    member(`${name}.workspace = true\nother = { path = "../hidden" }`),
  ]) {
    const result = inspect(source, lock("?branch=main"), { "crates/game/Cargo.toml": value });
    assert.equal(result.outcome, "UNVERIFIED");
    assert.match(result.fixes[0].action, /Cargo\.lock manually/);
    assert.doesNotMatch(JSON.stringify(result), /\.\.\/hidden/);
  }
});

test("workspace members through symbolic directory links are unverified", t => {
  const game = project(t);
  game.write("Cargo.toml", workspace('"crates/game"'));
  game.write("Cargo.lock", lock("?branch=main"));
  mkdirSync(join(game.root, "alternate", "game"), { recursive: true });
  game.write("alternate/game/Cargo.toml", member());
  symlinkSync("alternate", join(game.root, "crates"));
  assert.equal(sdkReport(game.root).checks[0].status, "UNVERIFIED");
});
