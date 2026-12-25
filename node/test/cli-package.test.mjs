import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture as paymentFixture } from "./quality-payment-fixture.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACK = fileURLToPath(new URL("../../scripts/pack-cli.mjs", import.meta.url));
const NAME = "@randseed/cli";
const BIN = "node/bin/randseed.mjs";
const LIMIT_MS = 30_000;
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const ROOM = `
import { createServer } from "node:http";
createServer(async (req, res) => {
  const send = value => res.end(JSON.stringify(value));
  if (req.url === "/health") return send({ status: "ok", gameId: process.env.RANDSEED_GAME_ID });
  if (req.url === "/manifest") return send({ title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 1,
    tickRateHz: 5, persistentTable: false, playerViewMode: "private", activeRosterVersion: 1 });
  if (req.url === "/isGameOver") return send({ over: false });
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const { players } = JSON.parse(Buffer.concat(body));
  return send({ state: {}, persist: false, playerViews: Object.fromEntries(players.map(id => [id, {}])) });
}).listen(Number(process.env.PORT));`;

function run(cwd, command, args, expected = 0) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: LIMIT_MS });
  assert.equal(result.status, expected, result.error?.message ?? result.stderr);
  return result;
}

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-cli-package-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function unpack(t) {
  const temp = scratch(t);
  const directory = join(temp, "tarball");
  mkdirSync(directory);
  run(ROOT, process.execPath, [PACK, directory]);
  assert.deepEqual(readdirSync(directory), ["randseed-cli.tgz"]);
  const archive = join(directory, "randseed-cli.tgz");
  const result = run(temp, "tar", ["-xzf", archive]).stdout;
  assert.equal(result, "");
  return { root: join(temp, "package"), temp };
}

function saveGame(root, path, text) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

test("the extracted CLI has separate public metadata and source provenance", t => {
  const { root } = unpack(t);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const declared = JSON.parse(readFileSync(join(ROOT, "cli/package.json"), "utf8"));
  const sourceCommit = run(ROOT, "git", ["rev-parse", "HEAD"]).stdout.trim();
  assert.equal(manifest.name, NAME);
  assert.equal(manifest.version, declared.version);
  assert.deepEqual(manifest.repository, { type: "git", url: "git+https://github.com/RandSeedOrg/RandseedSDK.git" });
  assert.equal(manifest.randseedSourceCommit, sourceCommit);
  assert.deepEqual(manifest.bin, { randseed: BIN });
  for (const key of ["private", "dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "scripts", "exports"]) {
    assert.equal(Object.hasOwn(manifest, key), false, key);
  }
  assert.equal(statSync(join(root, BIN)).mode & 0o100, 0o100);

  const packed = JSON.parse(run(root, "npm", ["pack", "--dry-run", "--json", "--ignore-scripts"]).stdout)[0];
  assert.equal(packed.name, NAME);
  assert.equal(packed.version, declared.version);
  const paths = packed.files.map(file => file.path);
  assert.ok(paths.every(path => /^(?:package\.json|README\.md|LICENSE|node\/bin\/[\w-]+\.mjs|node\/dist\/[\w-]+\.js)$/.test(path)));
  for (const path of [BIN, "node/bin/room-check.mjs", "node/bin/quality-cargo.mjs", "node/dist/validators.js",
    "node/bin/deploy-room-membership.mjs", "node/bin/deploy-room-modules.mjs",
    "node/bin/report-findings.mjs", "node/bin/report-guidance.mjs",
    "node/bin/quality-payment-source.mjs", "node/bin/quality-payment-binding.mjs",
    "node/bin/quality-payment-driver.mjs", "node/bin/quality-payment-evidence.mjs", "node/bin/quality-payment-grant.mjs",
    "node/bin/quality-shell-bindings.mjs", "node/bin/quality-shell-origin.mjs", "node/bin/quality-play-base.mjs",
    "node/dist/contract-validation.js", "README.md", "LICENSE"]) {
    assert.ok(paths.includes(path), path);
  }
  assert.ok(!paths.includes("node/dist/index.js"), "Server SDK entrypoint stays out of the CLI");
});

test("the extracted CLI verifies a Rust SDK lock and reports changed source identity", t => {
  const { root, temp } = unpack(t);
  const game = join(temp, "rust");
  const repo = "https://github.com/RandSeedOrg/RandseedSDK.git";
  saveGame(game, ".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  saveGame(game, "dist/index.html", "<html><head></head></html>");
  saveGame(game, "Cargo.toml", `[dependencies]\nrandseed-game-sdk = { git = "${repo}" }\n`);
  saveGame(game, "randseed.quality.json", '{"version":1,"capabilities":["sdk"],"scenarios":["version-build"]}');
  saveGame(game, "test/randseed/version-build.test.mjs", "throw new Error('must not run');");
  const lock = `version = 4\n[[package]]\nname = "randseed-game-sdk"\nversion = "0.1.0"\nsource = "git+${repo}#${"a".repeat(40)}"\n`;
  saveGame(game, "Cargo.lock", lock);
  const inspect = exit => JSON.parse(run(game, join(root, BIN), ["preflight", "--read-only", "--json"], exit).stdout);
  assert.ok(inspect(2).checks.some(check => check.code === "SDK_PINS_MATCH"));
  saveGame(game, "Cargo.lock", lock.replace("#", "?branch=main#"));
  const invalid = inspect(1);
  assert.ok(invalid.checks.some(check => check.code === "SDK_PIN_MISMATCH"));
  assert.ok(invalid.fixes.some(fix => fix.file === "Cargo.lock"));
  const finding = invalid.findings.find(item => item.checkIndexes.some(index => invalid.checks[index].code === "SDK_PIN_MISMATCH"));
  assert.equal(finding.priority, "P0");
  assert.equal(finding.blocking, true);
  assert.ok(finding.repairSteps.length);
});

test("the extracted binary runs outside the SDK checkout and loads compiled validator imports", t => {
  const { root, temp } = unpack(t);
  const game = join(temp, "game");
  mkdirSync(join(game, ".github/workflows"), { recursive: true });
  mkdirSync(join(game, "dist"));
  writeFileSync(join(game, ".github/workflows/randseed-deploy.yml"), "# randseed-workflow-version: 19\n");
  writeFileSync(join(game, "dist/index.html"), "<html><head></head><body></body></html>");
  const cli = join(root, BIN);
  assert.match(run(game, cli, ["preflight", "--help"]).stdout, /Usage: randseed preflight/);
  assert.match(run(game, cli, ["preflight", "--help"]).stdout, /protocol\/quality\/payments\.md/);
  const actual = JSON.parse(run(game, cli, ["preflight", "--read-only", "--json"]).stdout);
  assert.ok(actual.checks.some(check => check.status === "PASS" && check.code === "CONFIG_VALID"));
  saveGame(game, "src/main.mjs", 'import { RuntimeClient } from "@randseed/game-sdk";\nnew RuntimeClient({ hostOrigin: customHost });');
  const rejected = JSON.parse(run(game, cli, ["preflight", "--read-only", "--json"], 1).stdout);
  assert.ok(rejected.checks.some(check => check.status === "FAIL" && check.code === "SOURCE_SHELL_ORIGIN_OVERRIDE"));
  const checker = run(game, process.execPath, [join(root, "node/bin/room-check.mjs")], 1);
  assert.match(checker.stderr, /usage: randseed-room/);
});

test("the packed CLI rejects legacy registry dependencies before installation", BUILD, t => {
  const { root, temp } = unpack(t);
  const game = join(temp, "server-pins");
  const server = "@randseed/server-sdk";
  const code = "SERVER_SDK_NPM_DEPRECATED";
  const gitSource = "git+https://github.com/RandSeedOrg/RandseedSDK.git#" + "a".repeat(40);
  saveGame(game, ".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  saveGame(game, "dist/index.html", "<html><head></head><body></body></html>");
  const git = (...args) => run(game, "git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
    "-c", "user.name=CLI Pins Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
  const cli = join(root, BIN);
  const accepted = { [server]: gitSource };
  saveGame(game, "package.json", JSON.stringify({ name: "fixture", dependencies: accepted, scripts: { build: "exit 99" } }));
  saveGame(game, "package-lock.json", JSON.stringify({
    lockfileVersion: 3,
    packages: { "": { dependencies: accepted }, [`node_modules/${server}`]: { resolved: gitSource } },
  }));
  const inspected = JSON.parse(run(game, cli, ["preflight", "--read-only", "--json"]).stdout);
  assert.ok(!inspected.checks.some(item => item.code === code));
  saveGame(game, "package.json", JSON.stringify({ name: "fixture", dependencies: { [server]: "0.2.0-beta.0" },
    scripts: { preinstall: "exit 98", build: "exit 99" } }));
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "-m", "Commit local SDK pin fixture");
  for (const flags of [[], ["--read-only"]]) {
    const report = JSON.parse(run(game, cli, ["preflight", "--json", ...flags], 1).stdout);
    assert.deepEqual(report.checks.filter(item => item.status === "FAIL").map(item => item.code), [code]);
    assert.match(report.findings.find(item => item.code === code).repairSteps[0], /RandseedSDK\.git#<reviewed-full-sha>/);
    assert.ok(!report.checks.some(item => item.code === "DEPENDENCY_INSTALL_FAILED"));
  }
});

test("the packed CLI completes an opted-in local Room check using its bundled validators", BUILD, t => {
  const { root, temp } = unpack(t);
  const game = join(temp, "room");
  saveGame(game, ".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  saveGame(game, "dist/index.html", "<html><head></head><body></body></html>");
  saveGame(game, "build/server.mjs", ROOM);
  saveGame(game, "randseed.fullstack.json", JSON.stringify({
    backend: { runtime: `nodejs-${process.versions.node.split(".")[0]}`, entrypoint: "build/server.mjs" },
    room: { allocationPolicy: "matchmaking" },
  }));
  saveGame(game, "randseed.quality.json", JSON.stringify({
    version: 1, capabilities: ["room"], scenarios: ["version-build"], room: { players: ["seat-test"] },
  }));
  saveGame(game, "test/randseed/version-build.test.mjs", "export default ({assert}) => assert.ok(true);");
  const git = (...args) => run(game, "git", ["-c", "core.hooksPath=/dev/null", ...args]);
  git("init", "--quiet");
  git("add", "--all");
  git("-c", "user.name=CLI Room Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Commit local Room fixture");
  const actual = JSON.parse(run(game, join(root, BIN), ["preflight", "--json"]).stdout);
  assert.ok(actual.checks.some(check => check.status === "PASS" && check.code === "QUALITY_ROOM_PASSED"));
});

test("the packed CLI distinguishes production fulfillment from a POSTED grant", BUILD, t => {
  const { root } = unpack(t);
  const cli = join(root, BIN);
  for (const [behavior, exit, status, paymentCase] of [
    ["correct", 0, "PASS", undefined], ["wrong-posted", 1, "FAIL", "fulfillment"],
  ]) {
    const game = paymentFixture(t, { cli, behavior, durable: behavior === "correct" });
    game.commit();
    const report = game.preflight(exit);
    const check = report.checks.find(row => row.group === "payments");
    assert.equal(check?.status, status);
    assert.equal(check.paymentCase, paymentCase);
  }
});

test("pack rejects missing, relative, and nonempty output directories", t => {
  const directory = scratch(t);
  const marker = join(directory, "marker");
  writeFileSync(marker, "Keep existing files");
  for (const args of [[], ["./relative"], [join(directory, "missing")], [directory]]) {
    assert.match(run(ROOT, process.execPath, [PACK, ...args], 1).stderr, /output directory/);
  }
  assert.deepEqual(readdirSync(directory), ["marker"]);
  assert.equal(readFileSync(marker, "utf8"), "Keep existing files");
});
