import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture as paymentFixture } from "./quality-payment-fixture.mjs";
import { saveClockFixture } from "./support/clock-fixture.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACK = fileURLToPath(new URL("../../scripts/pack-cli.mjs", import.meta.url));
const NAME = "@randseed/cli";
const BIN = "node/bin/randseed.mjs";
const LIMIT_MS = 30_000;
const GUARD_PREFIX = "QUALITY_GUARD_V2_";
const PRIVATE_FIXTURE_DATA = /private_move|private_id_|private_guard_|private_units|private_daily_claim|private_grants|private_eligibility/;
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const ROOM = (manifestFields = "") => `
import { createServer } from "node:http";
createServer(async (req, res) => {
  const send = value => res.end(JSON.stringify(value));
  if (req.url === "/health") return send({ status: "ok", gameId: process.env.RANDSEED_GAME_ID });
  if (req.url === "/manifest") return send({ title: "Fixture", version: "1", minPlayers: 1, maxPlayers: 1,
    tickRateHz: 5, persistentTable: false, playerViewMode: "private", activeRosterVersion: 1${manifestFields} });
  if (req.url === "/isGameOver") return send({ over: false });
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const { players } = JSON.parse(Buffer.concat(body));
  return send({ state: {}, persist: false, playerViews: Object.fromEntries(players.map(id => [id, {}])) });
}).listen(Number(process.env.PORT));`;

function run(cwd, command, args, expected = 0) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: LIMIT_MS });
  assert.equal(result.status, expected, result.error?.message ?? (result.stderr || result.stdout));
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
    "node/bin/report-findings.mjs", "node/bin/report-guidance.mjs", "node/bin/quality-guard-v2.mjs",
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

function saveRoomConfiguration(game) {
  saveGame(game, "randseed.fullstack.json", JSON.stringify({
    backend: { runtime: `nodejs-${process.versions.node.split(".")[0]}`, entrypoint: "build/server.mjs" },
    room: { allocationPolicy: "matchmaking" },
  }));
}

function packedRoom(t) {
  const { root, temp } = unpack(t);
  const game = join(temp, "room");
  saveGame(game, ".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  saveGame(game, "dist/index.html", "<html><head></head><body></body></html>");
  saveGame(game, "build/server.mjs", ROOM());
  saveRoomConfiguration(game);
  saveGame(game, "randseed.quality.json", JSON.stringify({
    version: 1, capabilities: ["room"], scenarios: ["version-build"], room: { players: ["seat-test"] },
  }));
  saveGame(game, "test/randseed/version-build.test.mjs", "export default ({assert}) => assert.ok(true);");
  const git = (...args) => run(game, "git", ["-c", "core.hooksPath=/dev/null", ...args]);
  git("init", "--quiet");
  function commit() {
    git("add", "--all");
    git("-c", "user.name=CLI Room Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Commit local Room fixture");
  }
  function preflight(status, ...args) {
    const result = run(game, join(root, BIN), ["preflight", ...args], status);
    assert.equal(result.stderr, "");
    assert.doesNotMatch(result.stdout, PRIVATE_FIXTURE_DATA);
    return args.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
  }
  return { game, commit, preflight };
}

test("the packed CLI completes an opted-in local Room check using its bundled validators", BUILD, t => {
  const { commit, preflight } = packedRoom(t);
  commit();
  const actual = preflight(0, "--json");
  assert.ok(actual.checks.some(check => check.status === "PASS" && check.code === "QUALITY_ROOM_PASSED"));
});

const GUARD_DRIVER_BODY = `
const rooms = new Map();
const projection = room => ({ private_units: room.units, open: room.open });

function processInput(room, data, actionId, atMs) {
  if (atMs >= room.deadlineMs) room.open = false;
  if (!data) return;
  if (room.receipts.has(actionId)) return room.receipts.get(actionId);
  let status = "rejected";
  const eligible = data.action === "private_move" && data.actionGuard === room.currentGuard;
  const late = atMs > room.deadlineMs;
  if (eligible && (room.open || late && fault === "late-apply")) {
    if (!noEffect) room.units -= 1;
    status = "applied";
  } else if (!room.open && (fault === "effects" || late && fault === "late-effects")) {
    room.units -= 1;
  }
  const receipt = { actionId: fault === "receipt" ? "private_id_wrong" : actionId, status };
  room.receipts.set(actionId, receipt);
  return receipt;
}

function observe(room, { data, actionId, originalGuard }, atMs, before = projection(room)) {
  const receipt = processInput(room, data, actionId, atMs);
  return { data, actionId, originalGuard, receipt, before, after: projection(room) };
}

function observeAtExpiry(room, intent, atMs) {
  const control = { ...room, receipts: new Map(room.receipts) };
  processInput(control, undefined, undefined, atMs);
  return observe(room, intent, atMs, projection(control));
}

export function runGuardCase(kind, { delayMs, replay }) {
  if (kind === omitCase && (kind !== "delayed" || delayMs === 1500)) return;
  if (replay) {
    return observe(rooms.get(replay.actionId), replay, replay.delayMs);
  }
  const actionId = "private_id_" + kind + (delayMs ?? "");
  const deadlineMs = policy?.validForMs === null ? Infinity : policy?.validForMs ?? 2000;
  const room = { units: 2, open: true, currentGuard: "private_guard_original", deadlineMs, receipts: new Map() };
  rooms.set(actionId, room);
  const originalGuard = room.currentGuard;
  const intent = { data: { action: "private_move", actionGuard: originalGuard }, actionId, originalGuard };
  if (kind === "stale") {
    room.currentGuard = "private_guard_changed";
    return { ...observe(room, intent, 0), currentGuard: room.currentGuard };
  }
  if (kind === "expired") {
    return { ...observeAtExpiry(room, intent, deadlineMs), deadlineMs, processedAtMs: deadlineMs };
  }
  if (delayMs >= deadlineMs) {
    const evidence = observeAtExpiry(room, intent, delayMs);
    return { ...evidence, delayMs, expectedAfter: evidence.before };
  }
  const expectedAfter = { private_units: noEffect ? 2 : 1, open: true };
  return { ...observe(room, intent, delayMs), delayMs, expectedAfter };
}
`;

function guardDriver({ fault, policy, noEffect = false, omitCase }) {
  return `const fault = ${JSON.stringify(fault)};
const noEffect = ${JSON.stringify(noEffect)};
const omitCase = ${JSON.stringify(omitCase)};
export const policy = ${JSON.stringify(policy)};
${GUARD_DRIVER_BODY}`;
}

function clockExample(marker = "guard-v2-clock-example") {
  const guide = readFileSync(join(ROOT, "protocol/quality/README.md"), "utf8");
  const fence = "<!-- " + marker + " -->\n```js\n";
  const sample = guide.replaceAll("\r\n", "\n").split(fence)[1]?.split("\n```")[0];
  assert.ok(sample, "The migration guide marks its runnable clock example.");
  return sample;
}

function saveGuardCase(game, { manifest, clock = clockExample(), capabilities = ["room", "guardV2"], ...driverOptions }) {
  saveGame(game, "build/server.mjs", ROOM(manifest));
  saveGame(game, "randseed.quality.json", JSON.stringify({
    version: 1, capabilities, scenarios: ["clock"],
    ...(capabilities.includes("room") && { room: { players: ["seat-test"] } }),
  }));
  saveGame(game, "test/randseed/clock.test.mjs", clock);
  saveGame(game, "test/randseed/bind-guard-driver.mjs", guardDriver(driverOptions));
}

function assertClockPassed(report, assertions) {
  const clock = report.checks.find(check => check.group === "clock" && check.code === "QUALITY_SCENARIO_PASSED");
  assert.equal(clock?.status, "PASS");
  assert.equal(clock.assertions, assertions);
}

function guardCheck(report, suffix, status) {
  const code = GUARD_PREFIX + suffix;
  const index = report.checks.findIndex(check => check.code === code && check.group === "guardV2");
  assert.ok(index >= 0, code);
  assert.equal(report.checks[index].status, status, code);
  if (status === "PASS") return;
  const finding = report.findings.find(item => item.code === code);
  assert.deepEqual(finding.checkIndexes, [index], code);
  assert.equal(finding.blocking, true, code);
  assert.ok(finding.fixIndexes.some(fixIndex => report.fixes[fixIndex].code === code), code);
  if (status === "FAIL") {
    assert.equal(finding.category, "CODE_RISK", code);
    assert.equal(finding.priority, "P0", code);
  }
  return finding;
}

const V2_MANIFEST = ', guardedHumanActionsVersion: 2, guardedHumanActions: [...["private_move"]]';
const LEGACY_MANIFEST = ', guardedHumanActions: [...["private_move"]]';
const COUNTED_ONLY = "export default ({ assert }) => assert.ok(true);";

test("packed Guard v2 preflight binds the documented clock to staged manifest actions", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  saveGuardCase(game, { manifest: V2_MANIFEST });
  commit();
  const inspected = preflight(2, "--read-only", "--json");
  assert.equal(guardCheck(inspected, "MANIFEST_UNVERIFIED", "UNVERIFIED").category, "READ_ONLY_SKIPPED");
  guardCheck(inspected, "CASES_UNVERIFIED", "UNVERIFIED");
  saveGuardCase(game, { manifest: V2_MANIFEST, fault: "receipt" });
  const passed = preflight(0, "--json");
  guardCheck(passed, "MANIFEST_PASSED", "PASS");
  guardCheck(passed, "CASES_PASSED", "PASS");
  assertClockPassed(passed, 7);

  const failures = [
    { manifest: V2_MANIFEST, fault: "receipt" },
    { manifest: V2_MANIFEST, fault: "effects" },
    { manifest: V2_MANIFEST.replace("private_move", "private_move_other") },
  ];
  for (const options of failures) {
    saveGuardCase(game, options);
    commit();
    const report = preflight(1, "--json");
    guardCheck(report, "MANIFEST_PASSED", "PASS");
    guardCheck(report, "CASES_MISMATCH", "FAIL");
  }
  assert.match(preflight(1), /CODE_RISK P0 \(blocking\) QUALITY_GUARD_V2_CASES_MISMATCH/);
});

test("packed Guard v2 preflight distinguishes missing evidence, a legacy manifest failure and a legacy advisory", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  saveGuardCase(game, { manifest: V2_MANIFEST, clock: COUNTED_ONLY });
  commit();
  const missing = preflight(2, "--json");
  guardCheck(missing, "MANIFEST_PASSED", "PASS");
  const finding = guardCheck(missing, "CASES_UNVERIFIED", "UNVERIFIED");
  assert.match(finding.repairSteps.join(" "), /guardV2\.checkCase/);
  assert.match(preflight(2), /UNVERIFIED.*QUALITY_GUARD_V2_CASES_UNVERIFIED/);
  saveGuardCase(game, { manifest: LEGACY_MANIFEST, clock: COUNTED_ONLY });
  commit();
  const mismatch = preflight(1, "--json");
  guardCheck(mismatch, "MANIFEST_MISMATCH", "FAIL");
  guardCheck(mismatch, "CASES_UNVERIFIED", "UNVERIFIED");
  assert.match(preflight(1), /guardedHumanActionsVersion: 2/);
  saveGuardCase(game, { manifest: V2_MANIFEST, capabilities: ["guardV2"] });
  commit();
  const unavailable = preflight(2, "--json");
  assert.equal(guardCheck(unavailable, "MANIFEST_UNVERIFIED", "UNVERIFIED").category, "VALIDATION_REQUIRED");
  saveGuardCase(game, { manifest: LEGACY_MANIFEST, clock: COUNTED_ONLY, capabilities: ["room"] });
  commit();
  const legacy = preflight(0, "--json");
  assert.ok(legacy.checks.some(check => check.group === "clock" && check.status === "PASS" && check.assertions === 1));
  assert.ok(!legacy.checks.some(check => check.group === "guardV2"));
  const review = legacy.findings.find(item => item.code === "QUALITY_GUARD_LEGACY_REVIEW");
  assert.equal(review.blocking, false);
  assert.match(preflight(0), /WARNING .*QUALITY_GUARD_LEGACY_REVIEW/);
});

test("packed Guard v2 preflight accepts game-specific deadlines and idempotent effects", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  const cases = [
    [{ policy: { validForMs: 800 } }, 7],
    [{ policy: { validForMs: 100 } }, 8],
    [{ policy: { validForMs: null } }, 6],
    [{ policy: { idempotent: true }, noEffect: true }, 7],
  ];
  for (const [options, assertions] of cases) {
    saveGuardCase(game, { manifest: V2_MANIFEST, ...options });
    commit();
    const report = preflight(0, "--json");
    guardCheck(report, "MANIFEST_PASSED", "PASS");
    guardCheck(report, "CASES_PASSED", "PASS");
    assertClockPassed(report, assertions);
  }
});

test("packed Guard v2 preflight fails contradictory timing, effects and receipt evidence", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  const cases = [
    { policy: { validForMs: 800 }, fault: "late-apply" },
    { policy: { validForMs: 800 }, fault: "late-effects" },
    { noEffect: true },
    { policy: { idempotent: true }, noEffect: true, fault: "receipt" },
  ];
  for (const options of cases) {
    saveGuardCase(game, { manifest: V2_MANIFEST, ...options });
    commit();
    const report = preflight(1, "--json");
    guardCheck(report, "MANIFEST_PASSED", "PASS");
    guardCheck(report, "CASES_MISMATCH", "FAIL");
  }
});

test("packed untimed Guard v2 preflight requires delayed, stale and duplicate evidence", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  for (const omitCase of ["delayed", "stale", "duplicate"]) {
    saveGuardCase(game, { manifest: V2_MANIFEST, policy: { validForMs: null }, omitCase });
    commit();
    const report = preflight(2, "--json");
    guardCheck(report, "MANIFEST_PASSED", "PASS");
    guardCheck(report, "CASES_UNVERIFIED", "UNVERIFIED");
    assertClockPassed(report, 5);
  }
});

function saveAuthorityCase(game, { manifest = V2_MANIFEST, guard = false, ...settings } = {}) {
  saveClockFixture(game, saveGame, {
    roomSource: ROOM(manifest),
    scenario: clockExample("authoritative-clock-example"),
    guard: guard ? { scenario: clockExample(), driver: guardDriver({}) } : undefined,
    settings,
  });
}

function assertAuthority(report, suffix, status) {
  const code = "QUALITY_AUTHORITATIVE_CLOCK_" + suffix;
  const checks = report.checks.filter(check => check.group === "authoritativeClock");
  assert.deepEqual(checks.map(check => [check.code, check.status]), [[code, status]]);
}

test("the packed guide observes non-UTC resets, cooldowns and replayable time fallback", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  for (const settings of [{}, { mode: "cooldown" }, { fallback: "host", manifest: LEGACY_MANIFEST }]) {
    saveAuthorityCase(game, settings);
    commit();
    const report = preflight(0, "--json");
    assertAuthority(report, "PASSED", "PASS");
    assertClockPassed(report, settings.fallback ? 9 : 8);
    assert.ok(!report.checks.some(check => check.group === "guardV2"));
  }
});

test("the packed guide rejects wrong time authority, state recovery and effects", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  const faults = ["input-first", "client-clock", "client-day", "early", "lost-wallet", "countdown"];
  for (const fault of [...faults, "calendar-cooldown"]) {
    const mode = fault === "calendar-cooldown" ? "cooldown" : "calendar";
    saveAuthorityCase(game, { fault, mode });
    commit();
    assertAuthority(preflight(1, "--json"), "MISMATCH", "FAIL");
  }
  assert.match(preflight(1), /CODE_RISK P0 \(blocking\) QUALITY_AUTHORITATIVE_CLOCK_MISMATCH/);
  saveAuthorityCase(game, { fault: "double-grant" });
  commit();
  const excessive = preflight(1, "--json");
  assert.ok(excessive.checks.some(check => check.group === "clock" && check.code === "QUALITY_SCENARIO_FAILED"));
});

test("the packed clock keeps unsupported, unread and incomplete evidence unverified", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  saveAuthorityCase(game, { manifest: LEGACY_MANIFEST, markRun: true });
  commit();
  assertAuthority(preflight(2, "--read-only", "--json"), "UNVERIFIED", "UNVERIFIED");
  assert.equal(existsSync(join(game, "clock-driver-ran")), false);
  assertAuthority(preflight(2, "--json"), "HOST_UNVERIFIED", "UNVERIFIED");
  assert.equal(existsSync(join(game, "clock-driver-ran")), true);
  for (const settings of [{ fault: "missing-observation" }, { skip: true }]) {
    saveAuthorityCase(game, settings);
    commit();
    assertAuthority(preflight(2, "--json"), "UNVERIFIED", "UNVERIFIED");
  }
});

test("the packed clock can verify Guard v2 and authoritative time in one scenario", BUILD, t => {
  const { game, commit, preflight } = packedRoom(t);
  saveAuthorityCase(game, { guard: true });
  commit();
  const report = preflight(0, "--json");
  assertAuthority(report, "PASSED", "PASS");
  guardCheck(report, "MANIFEST_PASSED", "PASS");
  guardCheck(report, "CASES_PASSED", "PASS");
  assertClockPassed(report, 15);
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

function saveJointCase(game, fault) {
  saveRoomConfiguration(game.root);
  saveAuthorityCase(game.root, { guard: true, fault });
  const quality = JSON.parse(readFileSync(join(game.root, "randseed.quality.json"), "utf8"));
  game.save("randseed.quality.json", {
    ...quality, capabilities: [...quality.capabilities, "purchases"], scenarios: [...quality.scenarios, "payments"],
  });
  game.commit();
}

test("the packed CLI keeps Guard, authoritative time, and payment results independent", BUILD, t => {
  const { root } = unpack(t);
  const cli = join(root, BIN);
  const cases = [
    { durable: true, exit: 0, code: "QUALITY_SCENARIO_PASSED", status: "PASS" },
    { behavior: "wrong-posted", exit: 1, code: "QUALITY_SCENARIO_FAILED", status: "FAIL", phase: "fulfillment" },
    { fault: "client-clock", exit: 1, code: "PAYMENT_EVIDENCE_UNAVAILABLE", status: "UNVERIFIED", phase: "binding" },
  ];
  for (const { durable, behavior, fault, exit, code, status, phase } of cases) {
    const game = paymentFixture(t, { cli, behavior, durable });
    saveJointCase(game, fault);
    if (durable) {
      const inspected = game.preflight(2, "--read-only");
      guardCheck(inspected, "MANIFEST_UNVERIFIED", "UNVERIFIED");
      guardCheck(inspected, "CASES_UNVERIFIED", "UNVERIFIED");
      assertAuthority(inspected, "UNVERIFIED", "UNVERIFIED");
      assert.ok(inspected.checks.some(row => row.group === "payments" && row.code === "QUALITY_SCENARIO_NOT_RUN"));
    }
    const report = game.preflight(exit);
    guardCheck(report, "MANIFEST_PASSED", "PASS");
    guardCheck(report, "CASES_PASSED", "PASS");
    assertAuthority(report, fault ? "MISMATCH" : "PASSED", fault ? "FAIL" : "PASS");
    const payment = report.checks.find(row => row.group === "payments");
    assert.deepEqual([payment?.code, payment?.status, payment?.paymentCase], [code, status, phase]);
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
