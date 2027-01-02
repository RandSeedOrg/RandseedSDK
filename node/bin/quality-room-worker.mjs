import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Server } from "node:net";
import { fileURLToPath } from "node:url";

const LOOPBACK = "127.0.0.1";
const WORKER = fileURLToPath(import.meta.url);
const CHECKER = fileURLToPath(new URL("./room-check.mjs", import.meta.url));
const STARTUP_TIMEOUT_MS = 5_000;
const CHECKER_TIMEOUT_MS = 17_000;
// Up to 64 validated action names (64 ASCII bytes each), plus JSON and status lines.
const CHECKER_OUTPUT_LIMIT = 8_192;
const GUARD_MARKER = /^GUARD MANIFEST (v2|legacy|mismatch)(?: (\[.*\]))?\r?\n/;
const LOBBY_ENTRY_MARKER = /^LOBBY ENTRY (verified|unsupported|invalid|unavailable)\r?\n/;
const ROUTE_FAILURE = /^FAIL LOCAL (\/(?:health|manifest|init|tick|isGameOver|onPlayerJoin|onPlayerLeave)) \((?!request failed, timed out, or returned invalid JSON)/;
const MALFORMED_JSON = /^FAIL LOCAL (\/(?:health|manifest|init|tick|isGameOver|onPlayerJoin|onPlayerLeave)) \(request failed, timed out, or returned invalid JSON\)/;

function listenOnLoopback() {
  const listen = Server.prototype.listen;
  Server.prototype.listen = function (address, ...parameters) {
    const isOptions = address !== null && typeof address === "object";
    const port = isOptions ? address.port : address;
    if (!/^[0-9]+$/.test(String(port)) || ![0, Number(process.env.PORT)].includes(Number(port))) {
      throw new Error("Room preflight requires a TCP listener on the declared port.");
    }
    const callback = parameters.find(argument => typeof argument === "function");
    this.once("listening", () => {
      const bound = this.address();
      if (bound?.address === LOOPBACK) process.send({ kind: "randseed-room-ready", port: bound.port });
    });
    return listen.call(this, { host: LOOPBACK, port: 0, exclusive: true }, callback);
  };
}

function waitForListener(child) {
  return new Promise(resolve => {
    const finish = port => {
      clearTimeout(timer);
      resolve(port);
    };
    const timer = setTimeout(() => finish(), STARTUP_TIMEOUT_MS);
    child.once("error", () => finish());
    child.once("exit", () => finish());
    child.on("message", message => {
      if (message?.kind !== "randseed-room-ready") return;
      const { port } = message;
      finish(Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined);
    });
  });
}

function checkRoom(port, fixtures, preflight) {
  const result = spawnSync(process.execPath, [CHECKER, "integration", "--preflight-stdin"], {
    env: { ...process.env, ...fixtures, PORT: String(port) },
    input: JSON.stringify(preflight),
    encoding: "utf8", timeout: CHECKER_TIMEOUT_MS, maxBuffer: CHECKER_OUTPUT_LIMIT,
    killSignal: "SIGKILL", stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.error || ![0, 1].includes(result.status)) return { result: "unavailable" };
  const marker = GUARD_MARKER.exec(result.stdout);
  const afterGuard = marker ? result.stdout.slice(marker[0].length) : result.stdout;
  const lobby = preflight.lobbyEntry ? LOBBY_ENTRY_MARKER.exec(afterGuard) : null;
  const stdout = lobby ? afterGuard.slice(lobby[0].length) : afterGuard;
  const guard = marker?.[1];
  // The checker serializes this list only after validating the served manifest.
  const guardActions = guard === "v2" && marker[2] ? JSON.parse(marker[2]) : undefined;
  return { result: roomResult(result, stdout), guard, guardActions, lobbyEntry: lobby?.[1] };
}

function roomResult(result, stdout) {
  if (result.status === 0 && stdout?.startsWith("PASS LOCAL integration. Target host UNVERIFIED.")) return "pass";
  if (result.status !== 1) return "unavailable";
  if (result.stderr.startsWith("FAIL LOCAL /manifest (gameplay profile mismatch).")) return "gameplay_manifest";
  const failure = ROUTE_FAILURE.exec(result.stderr);
  if (failure) {
    const route = failure[1];
    const kind = result.stderr.startsWith(`FAIL LOCAL ${route} (result unit roster mismatch).`)
      ? "result_roster" : "fail";
    return `${kind} ${route}`;
  }
  const incomplete = MALFORMED_JSON.exec(result.stderr);
  if (incomplete) return `incomplete ${incomplete[1]}`;
  if (result.stderr.startsWith("FAIL LOCAL configuration")) return "fixture";
  return "unavailable";
}

async function probe(entrypoint, { fixtures, preflight }) {
  const child = spawn(process.execPath, ["--import", import.meta.url, entrypoint], {
    env: process.env, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const exited = new Promise(resolve => {
    child.once("error", resolve);
    child.once("exit", resolve);
  });
  try {
    const port = await waitForListener(child);
    return port ? checkRoom(port, fixtures, preflight) : { result: "startup" };
  } finally {
    child.kill("SIGKILL");
    await exited;
  }
}

if (process.argv[1] === WORKER) {
  const [, , entrypoint] = process.argv;
  process.stdout.write(JSON.stringify(await probe(entrypoint, JSON.parse(readFileSync(0, "utf8")))));
} else if (typeof process.send === "function") {
  listenOnLoopback();
}
