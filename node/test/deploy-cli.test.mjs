import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const workflowPath = ".github/workflows/randseed-deploy.yml";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-preflight-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return {
    directory,
    write(path, contents) {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents);
    },
    run(...args) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: "utf8" });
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
  const result = game.run("preflight", "--json");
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
  const missing = game.run("preflight", "--json");
  assert.equal(missing.status, 2);
  assert.equal(workflowResult(missing).code, "WORKFLOW_MISSING");

  game.write(workflowPath, "# randseed-workflow-version: 20\n");
  const unknown = game.run("preflight", "--json");
  assert.equal(unknown.status, 2);
  assert.equal(workflowResult(unknown).code, "WORKFLOW_VERSION_UNSUPPORTED");
});

test("workflow inspection rejects a symbolic link in the path", t => {
  const game = fixture(t);
  const external = fixture(t);
  external.write("workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  symlinkSync(external.directory, join(game.directory, ".github"), "junction");
  const result = game.run("preflight", "--json");
  assert.equal(result.status, 1);
  assert.equal(workflowResult(result).code, "WORKFLOW_PATH_INVALID");
});

test("invalid workflow output paths are reported without echoing them", t => {
  const game = fixture(t);
  game.write(workflowPath, "# randseed-workflow-version: 19\n'frontend_build_dir=../unsafe-value\\n'\n");
  const result = game.run("preflight", "--json");
  assert.equal(result.status, 1);
  assert.equal(workflowResult(result).code, "WORKFLOW_FRONTEND_DIR_INVALID");
  assert.doesNotMatch(result.stdout, /unsafe-value/);
});

test("help and invalid invocation use fixed usage text", t => {
  const game = fixture(t);
  const help = game.run("preflight", "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /randseed preflight \[--build\] \[--json\]/);
  assert.equal(help.stderr, "");
  const invalid = game.run("preflight", "--invalid-secret");
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /Usage: randseed preflight/);
  assert.doesNotMatch(invalid.stderr, /secret/);
});
