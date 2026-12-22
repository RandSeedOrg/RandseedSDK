import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const HELPER = new URL("../../protocol/quality/room-connection.mjs", import.meta.url);
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };

// The disposable game's controller is imported by its scenario. The driver
// replaces transport I/O and reads the real view and action entry point.
function createGame({ entry, targetProtocol, defect }, createTransport) {
  let current;
  let status = "idle";
  let snapshot;
  let players = null;
  const losesReconnectSnapshot = defect === "drop-reconnect-snapshot" || defect === "stale-reconnect-snapshot";

  function onStatus(next) {
    status = next;
    if (status === "connected") return;
    players = null;
    if (status === "closed") current.transport.disconnect();
    else if (status !== "reconnecting" || defect !== "stale-reconnect-snapshot") snapshot = null;
  }

  function enter() {
    if (current && defect !== "duplicate-admission") return;
    const token = Symbol("connection");
    const isCurrent = () => defect === "stale-callback" || current?.token === token;
    const canReceive = () => isCurrent() && status !== "closed" && status !== "error";
    const options = {
      ...(targetProtocol === 2 && defect !== "protocol" ? { observationProtocol: 2 } : {}),
      onStatusChange(next) { if (canReceive()) onStatus(next); },
      onSnapshot(next) {
        if (!isCurrent() || status === "error") return;
        if (status === "closed" && next.phase !== "ended") return;
        if (status === "reconnecting" && losesReconnectSnapshot) return;
        // A current client can receive the fresh snapshot before it is ready to send.
        snapshot = next;
      },
      onPlayersChanged(next) { if (canReceive()) players = next; },
    };
    onStatus("connecting");
    current = { token, transport: createTransport(options) };
    current.transport.connect();
  }

  return {
    start() { if (entry === "automatic") enter(); },
    play: enter,
    leave() {
      if (status !== "closed") current.transport.disconnect();
      current = undefined;
      onStatus("idle");
    },
    attemptAction() {
      const ready = status === "connected" && (defect === "status-only" || snapshot?.phase === "active");
      if (ready) current.transport.sendAction();
    },
    view() {
      const unavailable = defect === "fake-self" ? 1 : defect === "unknown-is-zero" ? 0 : null;
      return { onlineCount: players?.length ?? unavailable, snapshotId: snapshot?.id ?? null };
    },
  };
}

function createDriver(inputs) {
  const clients = [];
  let admissions = 0;
  let actions = 0;
  let disconnects = 0;
  const { view, ...game } = createGame(inputs, options => {
    clients.push(options);
    return {
      connect() { admissions += 1; },
      sendAction() { actions += 1; },
      disconnect() { disconnects += 1; },
    };
  });
  return {
    ...game,
    emit(target, event) {
      const options = clients.at(target === "current" ? -1 : -2);
      if (event.type === "status") options.onStatusChange(event.status);
      if (event.type === "snapshot") options.onSnapshot(event);
      if (event.type === "players") options.onPlayersChanged(event.players);
    },
    observe() { return { admissions, actions, disconnects, options: clients.at(-1), ...view() }; },
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-room-connection-scenario-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, contents) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", "<!doctype html><html><head><title>Fixture</title></head><body></body></html>");
  save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: [], scenarios: ["multi-room"] }));
  save("game.mjs", `export ${createGame}\n`);
  copyFileSync(HELPER, join(root, "room-connection.mjs"));
  return {
    run(inputs, expected) {
      save("test/randseed/multi-room.test.mjs", [
        'import { verifyRoomConnectionLifecycle } from "../../room-connection.mjs";',
        'import { createGame } from "../../game.mjs";',
        String(createDriver),
        `const inputs = ${JSON.stringify(inputs)};`,
        'export default context => verifyRoomConnectionLifecycle(context, { ...inputs, createDriver: () => createDriver(inputs) });',
      ].join("\n"));
      git("add", "-A");
      git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Lifecycle fixture");
      const result = spawnSync(process.execPath, [CLI, "preflight", "--json"], { cwd: root, encoding: "utf8", timeout: 35_000 });
      assert.equal(result.status, expected, result.error?.message ?? result.stdout);
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout).checks.find(item => item.group === "multi-room");
    },
  };
}

const onDemand = { entry: "on-demand", targetProtocol: 2 };

test("preflight passes the lifecycle of a bound game on v2 and confirmed legacy targets", BUILD, t => {
  const game = fixture(t);
  for (const input of [onDemand, { entry: "automatic", targetProtocol: 1 }]) {
    const report = game.run(input, 0);
    assert.equal(report.code, "QUALITY_SCENARIO_PASSED");
    assert.ok(report.assertions >= 25);
  }
});

test("preflight fails for bound game defects in admission, readiness, presence, or old callbacks", BUILD, t => {
  const game = fixture(t);
  const defects = ["protocol", "duplicate-admission", "status-only", "fake-self", "unknown-is-zero", "stale-callback"];
  for (const defect of defects) {
    const report = game.run({ ...onDemand, defect }, 1);
    assert.equal(report.code, "QUALITY_SCENARIO_FAILED", defect);
    assert.ok(report.assertions > 0, defect);
  }
});

test("preflight leaves an unknown target protocol unverified", BUILD, t => {
  const report = fixture(t).run({ entry: "on-demand" }, 2);
  assert.equal(report.code, "QUALITY_SCENARIO_SKIPPED");
  assert.equal(report.assertions, 0);
});

test("preflight fails when reconnect loses a fresh snapshot or displays an earlier active snapshot", BUILD, t => {
  const game = fixture(t);
  for (const defect of ["drop-reconnect-snapshot", "stale-reconnect-snapshot"]) {
    const report = game.run({ ...onDemand, defect }, 1);
    assert.equal(report.code, "QUALITY_SCENARIO_FAILED", defect);
    assert.ok(report.assertions > 0, defect);
  }
});
