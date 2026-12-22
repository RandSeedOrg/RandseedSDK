import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const workflowPath = ".github/workflows/randseed-deploy.yml";
const canBuild = process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node);
const buildOnly = { skip: !canBuild && "Build preflight requires Linux and Node.js 22 or 24" };
const moduleIndex = '<html><head><script type="module" src="/main.js"></script></head></html>';
const roomTransport = 'export const roomHeaders = { "X-RandSeed-Room-Membership-V1": "1" };';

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
  assert.ok(report.checks[0].message.includes(`Node.js ${process.versions.node} on ${process.platform}`));
  assert.ok(report.checks.slice(1).every(check =>
    check.status === "UNVERIFIED" && check.code === "PREREQUISITE_UNAVAILABLE" && check.message.startsWith("Skipped.")));
});

test("a gitless v19 checkout can inspect current files without build evidence", t => {
  const game = fixture(t);
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("dist/index.html", "<html><head></head></html>");
  const result = game.run("preflight", "--read-only", "--json");
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, "inspect");
  assert.equal(report.revision, null);
  assert.ok(report.checks.some(check => check.code === "CONFIG_VALID"));
  assert.ok(!report.checks.some(check => check.code.startsWith("GIT_") || check.stage === "frontend"));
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
  return report;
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
  const { checks } = buildReport(game, revision, 0);
  assert.ok(checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
  assert.ok(checks.some(check => check.code === "PACKAGE_STATIC_GAME"));
  assert.equal(readFileSync(join(game.directory, "site/index.html"), "utf8"), "Invalid uncommitted HTML");
});

const peerConflictLog = `npm error code ERESOLVE
npm error Found: esbuild@0.25.12
npm error node_modules/esbuild
npm error   dev esbuild@"^0.25.0" from the root project
npm error
npm error Could not resolve dependency:
npm error peerOptional esbuild@"^0.27.0 || ^0.28.0" from vite@8.4.4
npm error node_modules/vite
npm error   vite@"^8.3.0" from the root project
npm error
npm error Conflicting peer dependency: esbuild@0.28.2
npm error private-tool-output: https://synthetic-credential@example.invalid/registry
`;

function assertInstallFixes(report) {
  assert.ok(report.checks.some(check => check.code === "NPM_PEER_CONFLICT" && check.status === "FAIL"));
  assert.deepEqual(report.checks.filter(check => check.code === "PREREQUISITE_UNAVAILABLE").map(check => check.stage),
    ["frontend", "backend", "package"]);
  assert.ok(report.checks.filter(check => check.code === "PREREQUISITE_UNAVAILABLE")
    .every(check => check.status === "UNVERIFIED" && check.message.startsWith("Skipped.")));
  const peer = report.fixes.find(fix => fix.code === "NPM_PEER_CONFLICT");
  const { kind, file, field, current, required, suggested } = peer;
  assert.deepEqual({ kind, file, field, current, required, suggested }, {
    kind: "error",
    file: "package.json",
    field: "devDependencies.esbuild",
    current: "^0.25.0",
    required: "^0.27.0 || ^0.28.0",
    suggested: "0.28.2",
  });
  assert.ok(report.fixes.some(fix => fix.code === "NPM_LOCKFILE_REFRESH" && fix.file === "package-lock.json"));
  const hook = report.fixes.find(fix => fix.code === "BACKEND_BUNDLE_HOOK_MISSING");
  assert.equal(hook.kind, "warning");
  assert.equal(hook.field, 'scripts["build:backend-bundle"]');
  assert.equal(hook.suggested, "npm run build:room");
  assert.match(report.fixes.at(-1).action, /commit them and run randseed preflight again/);
}

test("full-stack preflight distinguishes install, entrypoint, and successful packaging", buildOnly, t => {
  const game = fixture(t);
  const tools = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("randseed.fullstack.json", JSON.stringify({
    frontend: { assetsPath: "site" }, backend: { runtime: "nodejs-24", entrypoint: "server.mjs" },
  }));
  const pkg = { name: "preflight-fixture", version: "1.0.0", scripts: { build: "node build.mjs", "build:room": "node room.mjs" } };
  game.write("package.json", JSON.stringify({
    ...pkg, dependencies: { vite: "^8.3.0" }, devDependencies: { esbuild: "^0.25.0" },
  }));
  game.write("bun.lock", "{}");
  game.write("build.mjs", `import {mkdirSync, writeFileSync} from "node:fs";
mkdirSync("site");
writeFileSync("site/index.html", ${JSON.stringify(moduleIndex)});
writeFileSync("site/main.js", ${JSON.stringify(roomTransport)});`);
  game.write("room.mjs", `import {mkdirSync, writeFileSync} from "node:fs";
mkdirSync("build");
writeFileSync("build/server.mjs", "export {};");`);
  const env = { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` };
  tools.write("npm", `#!/bin/sh\ncat >&2 <<'NPM_DIAGNOSTIC'\n${peerConflictLog}NPM_DIAGNOSTIC\nexit 1\n`, { mode: 0o700 });
  let revision = commit(game.directory);
  assertInstallFixes(buildReport(game, revision, 1, env));
  const terminal = game.runWithEnv(env, "preflight");
  assert.equal(terminal.status, 1);
  assert.match(terminal.stdout, /FIX package\.json devDependencies\.esbuild/);
  assert.match(terminal.stdout, /Required value \^0\.27\.0 \|\| \^0\.28\.0/);
  assert.match(terminal.stdout, /Suggested value 0\.28\.2/);
  assert.match(terminal.stdout, /WARNING package\.json scripts\["build:backend-bundle"\]/);
  assert.match(terminal.stdout, /commit them and run randseed preflight again/);
  assert.doesNotMatch(terminal.stdout, /private-tool-output|synthetic-credential|example\.invalid/);
  assert.equal(terminal.stderr, "");

  rmSync(join(game.directory, "bun.lock"));
  game.write("package.json", JSON.stringify(pkg));
  game.write("package-lock.json", JSON.stringify({
    name: pkg.name, version: pkg.version, lockfileVersion: 3, packages: { "": { name: pkg.name, version: pkg.version } },
  }));
  revision = commit(game.directory);
  const missing = buildReport(game, revision, 1);
  assert.ok(missing.checks.some(check => check.code === "FRONTEND_ARTIFACT_READY"));
  assert.ok(missing.checks.some(check => check.code === "PACKAGE_ENTRYPOINT_MISSING" && check.status === "FAIL"));
  const alias = missing.fixes.find(fix => fix.code === "PACKAGE_ENTRYPOINT_MISSING");
  assert.equal(alias.kind, "error");
  assert.equal(alias.suggested, "npm run build:room");

  pkg.scripts["build:backend-bundle"] = "npm run build:room";
  game.write("package.json", JSON.stringify(pkg));
  revision = commit(game.directory);
  const complete = buildReport(game, revision, 0);
  assert.ok(complete.checks.some(check => check.code === "PACKAGE_ARCHIVE_READY"));
  assert.ok(complete.checks.some(check => check.code === "ROOM_MEMBERSHIP_TRANSPORT_READY"));
  assert.deepEqual(complete.fixes.map(fix => fix.code), ["QUALITY_ROOM_REVIEW"]);
  assert.equal(git(game.directory, "status", "--porcelain"), "");
});

test("unreliable npm diagnostics report a generic fix without leaking raw output", buildOnly, t => {
  const game = fixture(t);
  const tools = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("package.json", JSON.stringify({ scripts: { build: "echo fixture" } }));
  tools.write("npm", "#!/bin/sh\nprintf 'ERESOLVE private-tool-output\\n' >&2\nexit 1\n", { mode: 0o700 });
  const report = buildReport(game, commit(game.directory), 1,
    { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` });
  const fix = report.fixes.find(candidate => candidate.code === "NPM_PEER_CONFLICT");
  assert.equal(fix.file, "package.json");
  assert.equal(fix.field, undefined);
  assert.equal(fix.suggested, undefined);
  assert.match(fix.action, /Compare dependency versions and peer ranges/);
});

test("frozen npm install reports a lockfile repair and skips dependent stages", buildOnly, t => {
  const game = fixture(t);
  const tools = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("package.json", JSON.stringify({ scripts: { build: "echo fixture" } }));
  game.write("package-lock.json", "{}");
  tools.write("npm", `#!/bin/sh
test "$1" = ci || exit 2
cat >&2 <<'NPM_DIAGNOSTIC'
npm error code EUSAGE
npm error \`npm ci\` can only install packages when your package.json and package-lock.json are in sync.
npm error Missing: @tailwindcss/oxide-android-arm64@4.3.5 from lock file
npm error A complete log can be found in /tmp/private-tool-output
NPM_DIAGNOSTIC
exit 1
`, { mode: 0o700 });
  const env = { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` };
  const report = buildReport(game, commit(game.directory), 1, env);
  assert.ok(report.checks.some(check => check.stage === "install" && check.status === "FAIL"
    && check.code === "NPM_LOCKFILE_OUT_OF_SYNC"));
  assert.deepEqual(report.checks.filter(check => check.code === "PREREQUISITE_UNAVAILABLE").map(check => check.stage),
    ["frontend", "backend", "package"]);
  assert.deepEqual(report.fixes.map(fix => [fix.file, fix.code]), [["package-lock.json", "NPM_LOCKFILE_OUT_OF_SYNC"]]);
  const terminal = game.runWithEnv(env, "preflight");
  assert.equal(terminal.status, 1);
  assert.equal(terminal.stderr, "");
  assert.match(terminal.stdout, /FIX package-lock\.json \(NPM_LOCKFILE_OUT_OF_SYNC\)/);
  assert.match(terminal.stdout, /1 Missing.*@tailwindcss\/oxide-android-arm64@4\.3\.5/);
  assert.match(terminal.stdout, /npm install --package-lock-only --ignore-scripts/);
  assert.match(terminal.stdout, /commit them and run randseed preflight again/);
  assert.doesNotMatch(terminal.stdout, /private-tool-output/);
});

test("preflight rejects built SDK-like chunks and checks assets written by the backend hook", buildOnly, t => {
  const game = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("randseed.fullstack.json", JSON.stringify({ backend: { runtime: "nodejs-24", entrypoint: "server.mjs" } }));
  const manifest = { name: "browser-artifact-fixture", version: "1.0.0" };
  game.write("package.json", JSON.stringify({ ...manifest, scripts: {
    build: "node frontend.mjs", "build:backend-bundle": "node backend.mjs",
  } }));
  game.write("package-lock.json", JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { "": manifest } }));
  const asset = "assets/vendor/runtime-client.mjs";
  const writeAssetScript = `
import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("dist/assets/vendor", { recursive: true });
writeFileSync("dist/${asset}", "/* private-tool-output */ const host = window.parent");`;
  const writeIndexScript = `
mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.html", "<html><head></head></html>");`;
  game.write("frontend.mjs", writeAssetScript + writeIndexScript);
  game.write("backend.mjs", 'throw new Error("Should not run");');
  const frontend = buildReport(game, commit(game.directory), 1);
  assert.deepEqual(frontend.fixes.map(fix => [fix.file, fix.code]), [
    [`dist/${asset}`, "BROWSER_SHELL_ESCAPE"],
    ["randseed.quality.json", "QUALITY_ROOM_REVIEW"],
  ]);
  assert.ok(frontend.checks.some(check => check.stage === "backend" && check.code === "PREREQUISITE_UNAVAILABLE"));
  const terminal = game.run("preflight");
  assert.equal(terminal.status, 1);
  assert.equal(terminal.stderr, "");
  assert.match(terminal.stdout, /assets\/vendor\/runtime-client\.mjs contains blocked shell escape pattern "window\.parent"/);
  assert.doesNotMatch(terminal.stdout, /Should not run|private-tool-output/);

  game.write("frontend.mjs", 'import { mkdirSync, writeFileSync } from "node:fs";' + writeIndexScript);
  game.write("backend.mjs", writeAssetScript + '\nwriteFileSync("server.mjs", "export {};");');
  const backend = buildReport(game, commit(game.directory), 1);
  assert.ok(backend.checks.some(check => check.stage === "backend" && check.code === "COMMAND_SUCCEEDED"));
  assert.ok(backend.checks.some(check => check.stage === "frontend" && check.code === "BROWSER_SHELL_ESCAPE"));
  assert.ok(backend.checks.some(check => check.stage === "package" && check.code === "PREREQUISITE_UNAVAILABLE"));
  assert.equal(git(game.directory, "status", "--porcelain"), "");
});

test("Open Room uses browser modules after the backend hook changes the output", buildOnly, t => {
  const game = fixture(t);
  git(game.directory, "init", "--quiet");
  game.write(workflowPath, "# randseed-workflow-version: 19\n");
  game.write("randseed.fullstack.json", JSON.stringify({
    backend: { runtime: "nodejs-24", entrypoint: "server.mjs" }, room: { allocationPolicy: "open" },
  }));
  const manifest = { name: "final-room-artifact-fixture", version: "1.0.0" };
  game.write("package.json", JSON.stringify({ ...manifest, scripts: {
    build: "node frontend.mjs", "build:backend-bundle": "node backend.mjs",
  } }));
  game.write("package-lock.json", JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { "": manifest } }));
  const files = 'import { mkdirSync, writeFileSync } from "node:fs";\n';
  const frontend = code => `${files}mkdirSync("dist");\nwriteFileSync("dist/index.html", ${JSON.stringify(moduleIndex)});\n
writeFileSync("dist/main.js", ${JSON.stringify(code)});`;
  game.write("frontend.mjs", frontend("export {};"));
  game.write("backend.mjs", `${files}writeFileSync("dist/main.js", ${JSON.stringify(roomTransport)});
writeFileSync("server.mjs", "export {};");`);
  const passed = buildReport(game, commit(game.directory), 0);
  assert.deepEqual(passed.checks.filter(check => check.code.startsWith("ROOM_MEMBERSHIP_TRANSPORT_")).map(check => check.status), ["PASS"]);

  game.write("frontend.mjs", frontend(roomTransport));
  game.write("backend.mjs", files + 'writeFileSync("dist/main.js", "/* private-tool-output */ export {};");');
  const failed = buildReport(game, commit(game.directory), 1);
  const failures = failed.checks.filter(check => check.code.startsWith("ROOM_MEMBERSHIP_TRANSPORT_"));
  assert.deepEqual(failures.map(check => [check.stage, check.status, check.code]),
    [["frontend", "FAIL", "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED"]]);
  assert.ok(failed.checks.some(check => check.code === "PACKAGE_ENTRYPOINT_MISSING"));
  const fix = failed.fixes.find(item => item.code === "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED");
  assert.equal(fix.file, "dist/index.html");
  assert.match(fix.action, /official RoomClient.*real entry or directly preloaded module/);
  const terminal = game.run("preflight");
  assert.equal(terminal.status, 1);
  assert.match(terminal.stdout, /FIX dist\/index\.html \(ROOM_MEMBERSHIP_TRANSPORT_REQUIRED\)/);
  assert.doesNotMatch(terminal.stdout, /private-tool-output/);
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
  const { checks } = buildReport(game, commit(game.directory), 2,
    { ...process.env, PATH: `${tools.directory}:${process.env.PATH}` });
  assert.ok(checks.some(check => check.code === "CUSTOM_PACKAGE_UNSUPPORTED"));
  assert.equal(existsSync(marker), false);
});
