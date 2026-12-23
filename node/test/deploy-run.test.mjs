import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runBuild, withSnapshot } from "../bin/deploy-run.mjs";

const linux = process.platform === "linux";
const supportedBuild = linux && /^(?:22|24)\./.test(process.versions.node);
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
  mkdirSync(join(game, "dist", "node_modules"), { recursive: true });
  writeFileSync(join(game, "dist", "node_modules", "vendored.js"), "bundled dependency");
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
    assert.equal(existsSync(join(source, "dist", "node_modules", "vendored.js")), true);
    writeFileSync(join(source, "artifact"), "output");
  };
  withSnapshot(game, report, checkSnapshot);
  const snapshotCheck = report.checks[0];
  assert.equal(snapshotCheck.code, "GIT_SNAPSHOT_EXPORTED");
  assert.ok(snapshotCheck.message.includes(`Node.js ${process.versions.node} on linux`));
  assert.match(snapshotCheck.message, /Match the Node\.js build toolchain in your deployment workflow/);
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

const lockSignature = "npm error `npm ci` can only install packages when your package.json "
  + "and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file "
  + "with `npm install` before continuing.";

function installError(game, lines, plan = fullstack) {
  const checks = [];
  const fixes = [];
  writeFileSync(join(game, "failure"), lines.join("\n"));
  assert.equal(runBuild(game, plan, checks, "frontend", fixes), false);
  return { checks, fixes };
}

test("npm ci reports the lockfile mismatch and bounded safe examples", { skip: !linux }, t => {
  const game = stubCommands(t);
  const { checks, fixes } = installError(game, [
    "npm error code EUSAGE",
    lockSignature,
    "npm error Missing: @tailwindcss/oxide-android-arm64@4.3.5 from lock file",
    "npm error Missing: @rollup/rollup-linux-x64-gnu@4.61.0 from lock file",
    "npm error Missing: @esbuild/darwin-x64@0.28.2 from lock file",
    "npm error Missing: skipped-example@1.0.0 from lock file",
    "npm error Missing: dependency@https://registry.invalid/private-token from lock file",
    "npm error Invalid: lock file's esbuild@0.25.12 does not satisfy esbuild@0.28.2",
    "npm error Invalid: lock file's dependency@/private/path does not satisfy dependency@1.0.0",
    "npm error A complete log can be found in /tmp/private-npm-log",
  ]);
  assert.deepEqual(checks.map(check => [check.stage, check.status, check.code]), [
    ["install", "FAIL", "NPM_LOCKFILE_OUT_OF_SYNC"],
  ]);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].file, "package-lock.json");
  assert.match(fixes[0].reason, /5 Missing.*@tailwindcss\/oxide-android-arm64@4\.3\.5/);
  assert.match(fixes[0].reason, /2 Invalid.*esbuild@0\.25\.12 instead of esbuild@0\.28\.2/);
  assert.match(fixes[0].action, /without node_modules.*Keep the existing lockfile.*npm install --package-lock-only --ignore-scripts.*npm ci/);
  assert.doesNotMatch(JSON.stringify({ checks, fixes }), /private|skipped-example|https:|\/tmp\//);
  const calls = readFileSync(join(game, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line).args);
  assert.deepEqual(calls, [["ci"]]);
});

test("npm ci gives a specific Randseed SDK lock version diagnosis", { skip: !linux }, t => {
  const { checks, fixes } = installError(stubCommands(t), [
    "npm ERR! code EUSAGE",
    lockSignature.replace("npm error `npm ci`", "npm ERR! npm ci"),
    "npm ERR! Invalid: lock file's @randseed/game-sdk@0.16.5 does not satisfy @randseed/game-sdk@0.16.6",
  ]);
  assert.equal(checks[0].code, "NPM_SDK_VERSION_MISMATCH");
  assert.equal(fixes.length, 1);
  const { kind, code, file, field, current, required } = fixes[0];
  assert.deepEqual([kind, code, file, field, current, required], [
    "error", "NPM_SDK_VERSION_MISMATCH", "package-lock.json", "@randseed/game-sdk", "0.16.5", "0.16.6",
  ]);
});

test("ambiguous npm errors do not suggest a lockfile refresh", { skip: !linux }, t => {
  const game = stubCommands(t);
  for (const [lines, plan, code] of [
    [["npm error code EUSAGE", "npm error Missing: dependency@1.0.0 from lock file"], fullstack, "COMMAND_FAILED"],
    [[lockSignature], { ...fullstack, frozen: false }, "COMMAND_FAILED"],
    [["npm error code ENETUNREACH", lockSignature], fullstack, "COMMAND_UNAVAILABLE"],
  ]) {
    const { checks, fixes } = installError(game, lines, plan);
    assert.equal(checks[0].code, code);
    assert.deepEqual(fixes, []);
  }
});
