import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const workflowPath = ".github/workflows/randseed-deploy.yml";
const canBuild = process.platform === "linux" && process.versions.node.startsWith("24.");
const buildOnly = { skip: !canBuild && "Build preflight requires Linux and Node.js 24" };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-preflight-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return {
    directory,
    write(path, contents, options) {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents, options);
    },
    run(...args) {
      return this.runWithEnv(process.env, ...args);
    },
    runWithEnv(env, ...args) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: directory, env, encoding: "utf8" });
      if (result.error) throw result.error;
      return result;
    },
  };
}

function workflowResult(result) {
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(typeof report.scope, "string");
  assert.ok(report.revision === null || typeof report.revision === "string");
  assert.ok(Array.isArray(report.checks));
  assert.ok(Array.isArray(report.fixes));
  const workflow = report.checks.find(check => check.stage === "workflow");
  assert.ok(workflow);
  assert.equal(typeof workflow.code, "string");
  assert.equal(typeof workflow.message, "string");
  return workflow;
}

test("read-only JSON inspection recognizes a v19 workflow without running game scripts", t => {
  const game = fixture(t);
  const workflow = "# randseed-workflow-version: 19\n";
  const html = "<!doctype html><html><head></head><body>Game</body></html>";
  game.write(workflowPath, workflow);
  game.write("index.html", html);
  game.write("package.json", JSON.stringify({
    scripts: { build: "node build.cjs", preinstall: "node build.cjs" },
  }));
  game.write("build.cjs", "require('node:fs').writeFileSync('script-executed', '1')");
  const result = game.run("preflight", "--read-only", "--json");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).scope, "inspect");
  assert.equal(JSON.parse(result.stdout).revision, null);
  assert.equal(workflowResult(result).status, "PASS");
  assert.equal(readFileSync(join(game.directory, workflowPath), "utf8"), workflow);
  assert.equal(readFileSync(join(game.directory, "index.html"), "utf8"), html);
  assert.equal(existsSync(join(game.directory, "script-executed")), false);
  assert.equal(existsSync(join(game.directory, "node_modules")), false);
});

test("missing and unknown workflow versions remain unverified", t => {
  const game = fixture(t);
  game.write("index.html", "<html><head></head></html>");
  const missing = game.run("preflight", "--read-only", "--json");
  assert.equal(missing.status, 2);
  assert.equal(workflowResult(missing).code, "WORKFLOW_MISSING");

  game.write(workflowPath, "# randseed-workflow-version: 20\n");
  const unknown = game.run("preflight", "--read-only", "--json");
  assert.equal(unknown.status, 2);
  assert.equal(workflowResult(unknown).code, "WORKFLOW_VERSION_UNSUPPORTED");
});

test("workflow inspection rejects a symbolic link in the path", t => {
  const game = fixture(t);
  const external = fixture(t);
  external.write("workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  symlinkSync(external.directory, join(game.directory, ".github"), "junction");
  const result = game.run("preflight", "--read-only", "--json");
  assert.equal(result.status, 1);
  assert.equal(workflowResult(result).code, "WORKFLOW_PATH_INVALID");
});

test("invalid workflow output paths are reported without echoing them", t => {
  const game = fixture(t);
  game.write(workflowPath, "# randseed-workflow-version: 19\n'frontend_build_dir=../unsafe-value\\n'\n");
  const result = game.run("preflight", "--read-only", "--json");
  assert.equal(result.status, 1);
  assert.equal(workflowResult(result).code, "WORKFLOW_FRONTEND_DIR_INVALID");
  assert.doesNotMatch(result.stdout, /unsafe-value/);
});

test("help and invalid invocation use fixed usage text", t => {
  const game = fixture(t);
  const help = game.run("preflight", "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /randseed preflight \[--read-only \| --build\] \[--json\]/);
  assert.match(help.stdout, /default checks committed HEAD/);
  assert.equal(help.stderr, "");
  const invalid = game.run("preflight", "--invalid-secret");
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /Usage: randseed preflight/);
  assert.doesNotMatch(invalid.stderr, /secret/);
  const conflicting = game.run("preflight", "--read-only", "--build");
  assert.equal(conflicting.status, 2);
  assert.equal(conflicting.stdout, "");
  assert.match(conflicting.stderr, /Usage: randseed preflight/);
});

test("default invocation reports unavailable build prerequisites and skipped stages", t => {
  const game = fixture(t);
  const result = game.run("preflight", "--json");
  assert.equal(result.status, 2);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "build");
  assert.equal(report.revision, null);
  assert.deepEqual(report.fixes, []);
  assert.equal(report.checks[0].code, canBuild ? "GIT_REVISION_UNAVAILABLE" : "BUILD_ENVIRONMENT_UNSUPPORTED");
  assert.ok(report.checks.slice(1).every(check =>
    check.status === "UNVERIFIED" && check.code === "PREREQUISITE_UNAVAILABLE" && check.message.startsWith("Skipped.")));
});

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commit(root) {
  git(root, "add", "-A");
  git(root, "-c", "user.name=Preflight Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Preflight fixture");
  return git(root, "rev-parse", "HEAD");
}

function buildReport(game, revision, expectedCode, env = process.env) {
  const result = game.runWithEnv(env, "preflight", "--json");
  assert.equal(result.status, expectedCode, result.stdout);
  assert.equal(result.stderr, "");
  assert.doesNotMatch(result.stdout, /private-tool-output/);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "build");
  assert.equal(report.revision, revision);
  return report.checks.map(check => check.code);
}

test("build preflight uses committed static files and the workflow output directory", buildOnly, t => {
  const game = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n'frontend_build_dir=site\\n'\n");
  game.write("site/index.html", "<html><head></head></html>");
  const revision = commit(game.directory);
  game.write("site/index.html", "Invalid uncommitted HTML");
  const defaultRun = game.run("preflight");
  assert.equal(defaultRun.status, 0);
  assert.match(defaultRun.stdout, /PASS frontend/);
  assert.match(defaultRun.stdout, /N\/A package/);
  assert.deepEqual(game.run("preflight", "--build").stdout, defaultRun.stdout);
  const checks = buildReport(game, revision, 0);
  assert.ok(checks.includes("FRONTEND_ARTIFACT_READY"));
  assert.ok(checks.includes("PACKAGE_STATIC_GAME"));
  assert.equal(readFileSync(join(game.directory, "site/index.html"), "utf8"), "Invalid uncommitted HTML");
});

test("full-stack preflight distinguishes install, entrypoint, and successful packaging", buildOnly, t => {
  const game = fixture(t);
  const tools = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("randseed.fullstack.json", JSON.stringify({
    frontend: { assetsPath: "site" }, backend: { runtime: "nodejs-24", entrypoint: "server.mjs" },
  }));
  const pkg = { name: "preflight-fixture", version: "1.0.0", scripts: { build: "node build.mjs", "build:room": "node room.mjs" } };
  game.write("package.json", JSON.stringify(pkg));
  game.write("bun.lock", "{}");
  game.write("build.mjs", `import {mkdirSync, writeFileSync} from "node:fs";
mkdirSync("site");
writeFileSync("site/index.html", "<html><head></head></html>");`);
  game.write("room.mjs", `import {mkdirSync, writeFileSync} from "node:fs";
mkdirSync("build");
writeFileSync("build/server.mjs", "export {};");`);
  tools.write("npm", "#!/bin/sh\nprintf 'ERESOLVE private-tool-output\\n' >&2\nexit 1\n", { mode: 0o700 });
  let revision = commit(game.directory);
  let checks = buildReport(game, revision, 1, { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` });
  assert.ok(checks.includes("NPM_PEER_CONFLICT"));
  assert.ok(!checks.includes("FRONTEND_ARTIFACT_READY"));

  rmSync(join(game.directory, "bun.lock"));
  game.write("package-lock.json", JSON.stringify({
    name: pkg.name, version: pkg.version, lockfileVersion: 3, packages: { "": { name: pkg.name, version: pkg.version } },
  }));
  revision = commit(game.directory);
  checks = buildReport(game, revision, 1);
  assert.ok(checks.includes("FRONTEND_ARTIFACT_READY"));
  assert.ok(checks.includes("PACKAGE_ENTRYPOINT_MISSING"));

  pkg.scripts["build:backend-bundle"] = "npm run build:room";
  game.write("package.json", JSON.stringify(pkg));
  revision = commit(game.directory);
  checks = buildReport(game, revision, 0);
  assert.ok(checks.includes("PACKAGE_ARCHIVE_READY"));
  assert.equal(git(game.directory, "status", "--porcelain"), "");
});

test("unsupported custom packaging prevents game scripts in build mode", buildOnly, t => {
  const game = fixture(t);
  const tools = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("package.json", JSON.stringify({
    scripts: { build: "echo fixture", "build:backend-bundle": "tar -czf /tmp/randseed-backend-package.tar.gz ." },
  }));
  const marker = join(tools.directory, "called");
  tools.write("npm", `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o700 });
  const checks = buildReport(game, commit(game.directory), 2,
    { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` });
  assert.ok(checks.includes("CUSTOM_PACKAGE_UNSUPPORTED"));
  assert.equal(existsSync(marker), false);
});
