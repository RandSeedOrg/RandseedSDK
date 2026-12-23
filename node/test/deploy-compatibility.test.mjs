import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkFrontend } from "../bin/deploy-artifacts.mjs";
import { workflowProfile } from "../bin/deploy-plan.mjs";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const workflow = ".github/workflows/randseed-deploy.yml";
const header = version => "# randseed-workflow-version: " + version + "\n";
const buildOnly = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const backend = { runtime: "nodejs", entrypoint: "server.mjs" };
const index = "<!doctype html><html><head></head><body>Synthetic fixture</body></html>";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-deploy-compatibility-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(name, data) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
  }
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Quality Test",
      "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  write("dist/index.html", index);
  return { root, write, commit() {
    git("init", "--quiet");
    git("add", "--all");
    git("commit", "-qm", "Synthetic compatibility fixture");
  }, check(expected, ...flags) {
    const result = spawnSync(process.execPath, [cli, "preflight", "--json", ...flags], { cwd: root, encoding: "utf8" });
    assert.equal(result.stderr, "");
    assert.equal(result.status, expected, result.stdout);
    return JSON.parse(result.stdout);
  } };
}

function check(report, code, status) {
  const row = report.checks.find(item => item.code === code);
  assert.equal(row?.status, status, JSON.stringify(report.checks));
  return row;
}

function noOpenRoomCheck(report) {
  assert.ok([...report.checks, ...report.fixes].every(item => !item.code.startsWith("ROOM_MEMBERSHIP_TRANSPORT_")));
}

test("legacy deployment and its ignored allocation intent remain unverified", t => {
  const game = fixture(t);
  game.write(workflow, header(18));
  game.write("randseed.fullstack.json", { backend, room: { allocationPolicy: "open" } });
  const report = game.check(2, "--read-only");
  assert.match(check(report, "WORKFLOW_V18_LEGACY", "UNVERIFIED").message, /update.*Creator/i);
  assert.match(check(report, "CONFIG_VALID", "PASS").message, /v18 ignores room\.allocationPolicy/);
  noOpenRoomCheck(report);
});

test("unsupported and contradictory workflow evidence does not enable Open Room", t => {
  const game = fixture(t);
  game.write("randseed.fullstack.json", { backend });
  check(game.check(2, "--read-only"), "WORKFLOW_MISSING", "UNVERIFIED");
  const legacyRules = "const maxFiles = 2000;\nconst maxBytes = 100 * 1024 * 1024;\n";
  const currentRules = "const maxFiles = 3000;\nconst maxBytes = 128 * 1024 * 1024;\n";
  for (const contents of [header(17), header(20), "name: missing marker\n", "  " + header(19),
    "#randseed-workflow-version:19\n", header(19) + header(19), header(19) + header(18),
    header(19) + legacyRules, header(19) + currentRules, header(18) + currentRules]) {
    game.write(workflow, contents);
    const report = game.check(2, "--read-only");
    check(report, "WORKFLOW_VERSION_UNSUPPORTED", "UNVERIFIED");
    noOpenRoomCheck(report);
  }
  game.write("randseed.fullstack.json", { backend, room: { allocationPolicy: "invalid-value" } });
  for (const version of [18, 19, 20]) {
    game.write(workflow, header(version));
    check(game.check(1, "--read-only"), "ROOM_POLICY_INVALID", "FAIL");
  }
  game.write("randseed.fullstack.json", { backend });
  game.write(workflow, header(18) + "'frontend_build_dir=../hidden-path\\n'\n");
  const report = game.check(1, "--read-only");
  check(report, "WORKFLOW_FRONTEND_DIR_INVALID", "FAIL");
  assert.doesNotMatch(JSON.stringify(report), /hidden-path/);
});

test("only supported Open Room requires final membership evidence", buildOnly, t => {
  const game = fixture(t);
  game.write("build/server.mjs", "export {};");
  game.write("randseed.fullstack.json", { backend });
  for (const [version, expected] of [[18, 2], [20, 2], [19, 1]]) {
    game.write(workflow, header(version));
    game.commit();
    const report = game.check(expected);
    check(report, "PACKAGE_ARCHIVE_READY", "PASS");
    if (version === 19) check(report, "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED", "FAIL");
    else noOpenRoomCheck(report);
  }
  game.write("randseed.fullstack.json", { backend, room: { allocationPolicy: "matchmaking" } });
  game.commit();
  noOpenRoomCheck(game.check(0));
});

test("legacy limits permit 1,999 files and reject the 2,000th", buildOnly, t => {
  const game = fixture(t);
  game.write(workflow, header(18));
  for (let i = 1; i < 1999; i++) game.write("dist/assets/" + i + ".png", "");
  game.commit();
  check(game.check(2), "FRONTEND_ARTIFACT_READY", "PASS");
  game.write("dist/assets/extra.png", "");
  game.commit();
  assert.match(check(game.check(1), "FRONTEND_OUTPUT_TOO_LARGE", "FAIL").message, /1,999 files and 100 MiB/);
  game.write(workflow, header(19));
  game.commit();
  check(game.check(0), "FRONTEND_ARTIFACT_READY", "PASS");
});

test("legacy byte totals preserve stricter local browser-code checks", t => {
  const game = fixture(t);
  const limits = workflowProfile(header(18)).browserLimits;
  const audit = (code, status) => {
    const checks = [];
    checkFrontend(game.root, { frontend: "dist", manager: null }, checks, [], limits);
    return check({ checks }, code, status);
  };
  const mib = 1024 * 1024;
  game.write("dist/browser.cjs", "window.parent");
  audit("BROWSER_SHELL_ESCAPE", "FAIL");
  truncateSync(join(game.root, "dist/browser.cjs"), 16 * mib + 1);
  audit("FRONTEND_FILE_TOO_LARGE", "FAIL");
  game.write("dist/browser.cjs", "export {};");
  game.write("dist/asset.data", "");
  truncateSync(join(game.root, "dist/asset.data"), 100 * mib - 256);
  audit("FRONTEND_ARTIFACT_READY", "PASS");
  truncateSync(join(game.root, "dist/asset.data"), 100 * mib);
  audit("FRONTEND_OUTPUT_TOO_LARGE", "FAIL");
});
