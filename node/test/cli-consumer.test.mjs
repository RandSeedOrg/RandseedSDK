import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACK = fileURLToPath(new URL("../../scripts/pack-cli.mjs", import.meta.url));
const BUILD_SUPPORTED = process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node);
const LIMIT_MS = 30_000;
const DECOY = "unexpected Git Server SDK binary";

function run(cwd, command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: LIMIT_MS });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.ok(!result.stderr.includes(DECOY));
  return result.stdout.trim();
}

function consumerEnv(root) {
  const user = join(root, "user.npmrc");
  const global = join(root, "global.npmrc");
  writeFileSync(user, "");
  writeFileSync(global, "");
  return {
    PATH: process.env.PATH,
    ...(process.env.NPM_CONFIG_CACHE ? { NPM_CONFIG_CACHE: process.env.NPM_CONFIG_CACHE } : {}),
    npm_config_userconfig: user,
    npm_config_globalconfig: global,
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_ignore_scripts: "true",
  };
}

function localBuildGame(game) {
  mkdirSync(join(game, ".github/workflows"), { recursive: true });
  mkdirSync(join(game, "dist"));
  writeFileSync(join(game, ".github/workflows/randseed-deploy.yml"), "# randseed-workflow-version: 19\n");
  writeFileSync(join(game, "dist/index.html"), "<html><head></head><body></body></html>");
  const git = (...args) => run(game, "git", ["-c", "core.hooksPath=/dev/null", ...args]);
  git("init", "--quiet");
  git("add", "--", ".github", "dist");
  git("-c", "user.name=Local CLI Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Trusted static export");
  return git("rev-parse", "HEAD");
}

function addServerSdkBin(game) {
  const installed = join(game, "node_modules", "@randseed", "server-sdk");
  const binaries = join(game, "node_modules", ".bin");
  writeDecoyPackage(installed);
  mkdirSync(binaries);
  symlinkSync("../@randseed/server-sdk/old.mjs", join(binaries, "randseed"));
}

function writeDecoyPackage(root) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: "@randseed/server-sdk", version: "0.0.0-decoy", bin: { randseed: "old.mjs" },
  }));
  writeFileSync(join(root, "old.mjs"), `#!/usr/bin/env node\nconsole.error(${JSON.stringify(DECOY)});\nprocess.exitCode = 47;\n`,
    { mode: 0o755 });
}

for (const decoy of [false, true]) {
  const label = decoy ? "with a Git Server SDK binary on the project's path" : "in an empty consumer";
  test(`npx uses the selected CLI tarball ${label}`, t => {
    const root = mkdtempSync(join(tmpdir(), "randseed-cli-consumer-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const game = join(root, "game");
    const output = join(root, "packed");
    const revision = localBuildGame(game);
    if (decoy) addServerSdkBin(game);
    mkdirSync(output);
    run(ROOT, process.execPath, [PACK, output]);
    const archive = join(output, "randseed-cli.tgz");
    const env = consumerEnv(root);
    // Use the exact local tarball so the fixture cannot satisfy a later public latest lookup.
    const preflight = (...args) => JSON.parse(run(game, "npx",
      ["--yes", "--offline", "--package", archive, "--", "randseed", "preflight", "--json", ...args], env));
    const inspect = preflight("--read-only");
    assert.equal(inspect.scope, "inspect");
    assert.ok(inspect.checks.some(check => check.status === "PASS" && check.code === "CONFIG_VALID"));
    if (BUILD_SUPPORTED) {
      const build = preflight();
      assert.equal(build.scope, "build");
      assert.equal(build.revision, revision);
      assert.ok(build.checks.some(check => check.status === "PASS" && check.code === "FRONTEND_ARTIFACT_READY"));
    }
  });
}

test("npx infers the CLI's sole bin with the old SDK and CLI installed together", t => {
  const root = mkdtempSync(join(tmpdir(), "randseed-cli-bin-selection-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const game = join(root, "game");
  const decoy = join(root, "decoy");
  const output = join(root, "packed");
  localBuildGame(game);
  writeDecoyPackage(decoy);
  writeFileSync(join(game, "package.json"), JSON.stringify({
    name: "cli-consumer-fixture", version: "0.0.0", private: true, scripts: { build: "node build.mjs" },
  }));
  writeFileSync(join(game, "build.mjs"), "");
  mkdirSync(output);
  run(ROOT, process.execPath, [PACK, output]);
  const archive = join(output, "randseed-cli.tgz");
  const env = consumerEnv(root);
  const install = path => run(game, "npm", ["install", "--offline", path], env);
  const link = join(game, "node_modules/.bin/randseed");
  install(decoy);
  assert.equal(readlinkSync(link), "../@randseed/server-sdk/old.mjs");
  install(archive);
  assert.equal(readlinkSync(link), "../@randseed/cli/node/bin/randseed.mjs");
  const installed = JSON.parse(readFileSync(join(game, "node_modules/@randseed/cli/package.json"), "utf8"));
  const report = JSON.parse(run(game, "npx", [
    "--yes", "--offline", `@randseed/cli@${installed.version}`, "preflight", "--read-only", "--json",
  ], env));
  assert.equal(report.scope, "inspect");
  assert.ok(report.checks.some(check => check.status === "PASS" && check.code === "CONFIG_VALID"));
});
