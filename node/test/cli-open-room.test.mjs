import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACK = fileURLToPath(new URL("../../scripts/pack-cli.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const COMMAND_TIMEOUT_MS = 30_000;
const READY = "ROOM_MEMBERSHIP_TRANSPORT_READY";
const REQUIRED = "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED";
const UNVERIFIED = "ROOM_MEMBERSHIP_TRANSPORT_UNVERIFIED";
const BUILD_REQUIRED = "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED";
const ENTRY = '<script type="module" src="/assets/index.mjs"></script>';
const PRELOAD = '<link rel="modulepreload" href="/assets/room.mjs">';
const TRANSPORT_FIXTURE = 'export const membershipHeader = "X-RandSeed-Room-Membership-V1";';
const LAZY_ENTRY = 'export const loadRoom = () => import("./room.mjs");';

let scratch;
let cli;

function run(cwd, executable, args, expected = 0) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS });
  assert.equal(result.status, expected, result.error?.message ?? (result.stderr || result.stdout));
  return result.stdout;
}

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "randseed-packed-open-room-"));
  const archives = join(scratch, "archives");
  mkdirSync(archives);
  run(ROOT, process.execPath, [PACK, archives]);
  run(scratch, "tar", ["-xzf", join(archives, "randseed-cli.tgz")]);
  const root = join(scratch, "package");
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.name, "@randseed/cli");
  assert.equal(manifest.randseedSourceCommit, run(ROOT, "git", ["rev-parse", "HEAD"]).trim());
  cli = join(root, manifest.bin.randseed);
});

after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function fixture({
  head = "", entry = LAZY_ENTRY, policy, runtime = "nodejs", workflow = "19", fullstack = true,
} = {}) {
  const game = mkdtempSync(join(scratch, "game-"));
  function save(name, data) {
    const file = join(game, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  const git = (...args) => run(game, "git", ["-c", "core.hooksPath=/dev/null", ...args]);
  save(".github/workflows/randseed-deploy.yml", `# randseed-workflow-version: ${workflow}\n`);
  save("dist/index.html", `<!doctype html><html><head>${head}</head><body></body></html>`);
  if (entry !== null) save("dist/assets/index.mjs", entry);
  save("dist/assets/room.mjs", TRANSPORT_FIXTURE);
  if (fullstack) {
    save("randseed.fullstack.json", JSON.stringify({
      backend: { runtime, entrypoint: "server.mjs" },
      ...(policy === undefined ? {} : { room: { allocationPolicy: policy } }),
    }));
    save("build/server.mjs", "export {};");
  }
  git("init", "--quiet");
  git("add", "--", ".");
  git("-c", "user.name=CLI Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Commit inert browser fixture");
  const revision = git("rev-parse", "HEAD").trim();
  return {
    check(expected, ...flags) {
      const report = JSON.parse(run(game, cli, ["preflight", "--json", ...flags], expected));
      assert.equal(report.revision, flags.includes("--read-only") ? null : revision);
      return report;
    },
  };
}

function membership(report) {
  return report.checks.filter(item => item.code.startsWith("ROOM_MEMBERSHIP_TRANSPORT_"));
}

function assertMembership(report, code, status) {
  assert.deepEqual(membership(report).map(check => [check.stage, check.code, check.status]), [
    ["frontend", code, status],
  ]);
}

test("the packed CLI rejects default Open when transport is confined to a lazy chunk", BUILD, () => {
  const report = fixture({ head: ENTRY }).check(1);
  assertMembership(report, REQUIRED, "FAIL");
  const fix = report.fixes.find(item => item.code === REQUIRED);
  assert.equal(fix?.kind, "error");
  assert.equal(fix?.file, "dist/index.html");
  assert.match(fix?.action ?? "", /entry|preload/i);
});

test("the packed CLI accepts entry or direct preload evidence independently of runtime", BUILD, () => {
  const direct = fixture({ head: ENTRY, policy: "open", entry: TRANSPORT_FIXTURE }).check(0);
  assertMembership(direct, READY, "PASS");
  const preloaded = fixture({ head: ENTRY + PRELOAD, runtime: "rust" }).check(0);
  assertMembership(preloaded, READY, "PASS");
  for (const report of [direct, preloaded]) {
    assert.ok(report.checks.some(check => check.status === "PASS" && check.code === "PACKAGE_ARCHIVE_READY"));
  }
});

test("the packed CLI requires a real entry even when a preload has transport evidence", BUILD, () => {
  const report = fixture({ head: ENTRY + PRELOAD, entry: null }).check(1);
  assertMembership(report, REQUIRED, "FAIL");
});

test("the packed CLI distinguishes ambiguous input and unsupported or oversized HTML", BUILD, () => {
  const entity = '<script type="m&#111;dule" src="/assets/index.mjs"></script>';
  const uncertain = fixture({ head: entity, entry: TRANSPORT_FIXTURE }).check(2);
  assertMembership(uncertain, UNVERIFIED, "UNVERIFIED");
  assert.equal(uncertain.fixes.find(fix => fix.code === UNVERIFIED)?.file, "dist/index.html");
  for (const head of [ENTRY + "<template></template>", ENTRY + "a".repeat(256 * 1024)]) {
    const report = fixture({ head, entry: TRANSPORT_FIXTURE }).check(1);
    assertMembership(report, REQUIRED, "FAIL");
  }
});

test("packed read-only inspection leaves existing artifacts unverified and adds an advisory only", () => {
  const report = fixture({ head: ENTRY, entry: TRANSPORT_FIXTURE }).check(0, "--read-only");
  assert.deepEqual(membership(report), []);
  const warning = report.fixes.find(fix => fix.code === BUILD_REQUIRED);
  assert.equal(warning?.kind, "warning");
  assert.equal(warning?.file, "randseed.fullstack.json");
  assert.match(warning?.action ?? "", /preflight/i);
});

test("the packed CLI does not apply the Open gate to static, matchmaking, or unknown workflows", BUILD, () => {
  for (const [options, exit] of [
    [{ fullstack: false }, 0],
    [{ policy: "matchmaking" }, 0],
    [{ workflow: "20" }, 2],
  ]) {
    const game = fixture(options);
    for (const report of [game.check(exit), game.check(exit, "--read-only")]) {
      assert.deepEqual(membership(report), []);
      assert.ok(!report.fixes.some(fix => fix.code === BUILD_REQUIRED));
    }
  }
});
