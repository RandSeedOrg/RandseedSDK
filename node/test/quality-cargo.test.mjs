import assert from "node:assert/strict";
import test from "node:test";
import { inspectCargo } from "../bin/quality-cargo.mjs";

const repo = "https://github.com/RandSeedOrg/RandseedSDK.git";
const sha = "a".repeat(40);
const name = "randseed-game-sdk";

function manifest(extra = "") {
  return `[dependencies]\n${name} = { git = "${repo}"${extra} }\n`;
}

function lock(query = "", commit = sha, origin = repo) {
  return `version = 4\n\n[[package]]\nname = "${name}"\nversion = "0.1.0"\nsource = "git+${origin}${query}#${commit}"\ndependencies = [\n "serde", # ignored\n]\n`;
}

function inspect(cargoManifest, cargoLock) {
  const files = { "Cargo.toml": cargoManifest, "Cargo.lock": cargoLock };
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
