import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runBuild, withSnapshot } from "../bin/deploy-run.mjs";

const linux = process.platform === "linux";
const supportedBuild = linux && process.versions.node.startsWith("24.");
const fullstack = {
  manager: "npm", frozen: true, frontend: "dist",
  backend: { runtime: "nodejs", entrypoint: "build/server.cjs", port: 8080 },
  hook: true, cargo: true,
};

function temp(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-preflight-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.email=test@example.invalid", "-c", "user.name=Test", ...args],
    { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();
}

test("snapshot uses committed HEAD, excludes dependencies and cleans up after errors", { skip: !supportedBuild }, t => {
  const game = temp(t);
  git(game, "init", "-q");
  writeFileSync(join(game, "index.html"), "committed");
  mkdirSync(join(game, "node_modules"));
  writeFileSync(join(game, "node_modules", "stale"), "old install");
  git(game, "add", ".");
  git(game, "commit", "-qm", "Game revision");
  writeFileSync(join(game, "index.html"), "edited");
  writeFileSync(join(game, "untracked"), "local");

  const report = { checks: [], revision: null };
  let snapshot;
  const checkSnapshot = source => {
    snapshot = source;
    assert.equal(report.revision, git(game, "rev-parse", "HEAD"));
    assert.equal(readFileSync(join(source, "index.html"), "utf8"), "committed");
    assert.equal(existsSync(join(source, "untracked")), false);
    assert.equal(existsSync(join(source, "node_modules")), false);
    writeFileSync(join(source, "artifact"), "output");
  };
  withSnapshot(game, report, checkSnapshot);
  assert.equal(existsSync(snapshot), false);
  assert.throws(() => withSnapshot(game, report, source => {
    checkSnapshot(source);
    throw new Error("fixture failure");
  }), /fixture failure/);
  assert.equal(existsSync(snapshot), false);
  assert.equal(readFileSync(join(game, "index.html"), "utf8"), "edited");
  assert.equal(existsSync(join(game, "artifact")), false);
  const subdirectory = { checks: [], revision: null };
  withSnapshot(join(game, "node_modules"), subdirectory, () => assert.fail("Unexpected build"));
  assert.equal(subdirectory.checks[0].code, "GIT_REVISION_UNAVAILABLE");
});

test("missing committed revision or unsupported platform stays unverified", t => {
  const report = { checks: [], revision: null };
  withSnapshot(temp(t), report, () => assert.fail("Unexpected build"));
  assert.equal(report.revision, null);
  assert.deepEqual(report.checks.map(check => [check.code, check.status]), [[
    supportedBuild ? "GIT_REVISION_UNAVAILABLE" : "BUILD_ENVIRONMENT_UNSUPPORTED", "UNVERIFIED",
  ]]);
});

function stubCommands(t) {
  const workspace = temp(t);
  const bin = join(workspace, "bin");
  mkdirSync(bin);
  const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const tool = path.basename(process.argv[1]);
fs.appendFileSync("calls", JSON.stringify({
  tool, args: process.argv.slice(2), frontend: process.env.BUILD_DIR, id: process.env.VITE_RANDSEED_GAME_ID,
  backend: [process.env.BACKEND_RUNTIME, process.env.BACKEND_ENTRYPOINT, process.env.BACKEND_PORT],
  credential: process.env.RANDSEED_TEST_CREDENTIAL,
  home: process.env.HOME,
}) + "\\n");
if (fs.existsSync("failure")) {
  fs.writeSync(2, fs.readFileSync("failure", "utf8"));
  process.exitCode = 1;
}
`;
  for (const tool of ["npm", "corepack", "cargo"]) writeFileSync(join(bin, tool), script, { mode: 0o700 });
  const originalPath = process.env.PATH;
  process.env.PATH = bin;
  process.env.RANDSEED_TEST_CREDENTIAL = "fixture-secret";
  t.after(() => {
    process.env.PATH = originalPath;
    delete process.env.RANDSEED_TEST_CREDENTIAL;
  });
  return workspace;
}

test("v19 commands run in stage order and receive disposable parameters", { skip: !linux }, t => {
  const game = stubCommands(t);
  const checks = [];
  for (const plan of [
    fullstack, { ...fullstack, frozen: false }, { ...fullstack, manager: "pnpm" }, { ...fullstack, manager: "yarn" },
  ]) assert.equal(runBuild(game, plan, checks, "frontend"), true);
  assert.equal(runBuild(game, fullstack, checks, "backend"), true);
  assert.equal(runBuild(game, {
    ...fullstack, hook: false, backend: { ...fullstack.backend, runtime: "rust" },
  }, checks, "backend"), true);

  const calls = readFileSync(join(game, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(calls.map(call => [call.tool, ...call.args]), [
    ["npm", "ci"], ["npm", "run", "build"], ["npm", "install"], ["npm", "run", "build"],
    ["corepack", "pnpm", "install", "--frozen-lockfile"], ["corepack", "pnpm", "run", "build"],
    ["corepack", "yarn", "install", "--frozen-lockfile"], ["corepack", "yarn", "build"],
    ["npm", "run", "build:backend-bundle"], ["cargo", "build", "--release", "--bin", "server.cjs"],
  ]);
  assert.ok(calls.every(call => call.id === "local-game" && call.frontend === "dist"
    && call.credential === undefined && !existsSync(call.home)));
  assert.deepEqual(calls.at(-1).backend, ["rust", "build/server.cjs", "8080"]);
  assert.ok(checks.every(check => check.status === "PASS"));
});

test("install errors stop the build and report redacted statuses", { skip: !linux }, t => {
  const game = stubCommands(t);
  for (const [error, status, code] of [
    ["ERESOLVE", "FAIL", "NPM_PEER_CONFLICT"],
    ["EAI_AGAIN", "UNVERIFIED", "COMMAND_UNAVAILABLE"],
    ["ordinary failure", "FAIL", "COMMAND_FAILED"],
  ]) {
    const checks = [];
    writeFileSync(join(game, "failure"), `${error}\nfixture-private-log`);
    assert.equal(runBuild(game, fullstack, checks, "frontend"), false);
    assert.deepEqual(checks.map(check => [check.stage, check.status, check.code]), [["install", status, code]]);
    assert.doesNotMatch(JSON.stringify(checks), /fixture-private-log/);
  }
  const calls = readFileSync(join(game, "calls"), "utf8").trim().split("\n");
  assert.deepEqual(calls.map(line => JSON.parse(line).args), [["ci"], ["ci"], ["ci"]]);
});
