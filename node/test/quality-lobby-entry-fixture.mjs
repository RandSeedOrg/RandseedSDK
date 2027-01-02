import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const SDK = new URL("../dist/index.js", import.meta.url).href;
const SECRET = "fixture-private-lobby-value";
const PLAYER_ID = "e".repeat(64);
const CALLBACK = {
  allowed: "return { allowed: true };",
  denied: "return { allowed: false };",
  malformed: "return { allowed: 1 };",
  failed: "throw Error(privateValue);",
  stalled: "return new Promise(() => {});",
  "room-invalid": "return { allowed: true };",
};

export const supportedLocalRuntime = process.platform === "linux" && /^(22|24)\./.test(process.versions.node);

function gameSource(behavior, calls) {
  const authorize = CALLBACK[behavior];
  return `import { createGameServer } from ${JSON.stringify(SDK)};
import { appendFileSync } from "node:fs";
const privateValue = ${JSON.stringify(SECRET)};
if (process.env.FIXTURE_LOBBY_SECRET) throw Error(privateValue);
const game = {
  manifest: () => ({ title: "Lobby", version: "1", minPlayers: 1, maxPlayers: 1,
    tickRateHz: 5, persistentTable: false }),
  init: ({ players }) => ({ state: { round: 1, player: players[0], marker: privateValue } }),
  tick: (_ctx, state) => ({ state: { ...state, round: 2 }, persist: ${behavior === "room-invalid" ? "privateValue" : "false"} }),
  onPlayerJoin: (_id, state) => ({ state }),
  onPlayerLeave: (_id, state) => ({ state }),
  isGameOver: () => ({ over: false }),
  ${authorize ? `authorizeLobbyEntry(input, state) {
    appendFileSync(${JSON.stringify(calls)}, "x");
    if (state.round !== 1 || state.marker !== privateValue || input.playerId !== state.player
      || !/^[0-9a-f]{32}$/.test(input.reference) || !input.operationId.startsWith("preflight:")
      || input.invitation !== undefined) throw Error(privateValue);
    ${authorize}
  }` : ""}
};
createGameServer(game, Number(process.env.PORT));
`;
}

function write(root, path, source) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, source);
}

function commit(root) {
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root });
  git("init", "--quiet");
  git("add", "-A");
  git("-c", "user.name=Synthetic Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Stage the Lobby fixture");
}

export function lobbyGame(t, { behavior, capabilities = ["room", "lobbyEntry"], runtime } = {}) {
  const sandbox = mkdtempSync(join(tmpdir(), "randseed-lobby-preflight-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const root = join(sandbox, "game");
  const calls = join(sandbox, "callback-count");
  write(root, ".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write(root, "dist/index.html", "<html><head></head><body></body></html>");
  write(root, "randseed.quality.json", JSON.stringify({ version: 1, capabilities,
    scenarios: ["version-build"], ...(capabilities.includes("room") && { room: { players: [PLAYER_ID] } }) }));
  write(root, "test/randseed/version-build.test.mjs", "export default ({assert}) => assert.ok(true);");
  if (behavior !== "static") {
    const major = process.versions.node.split(".")[0];
    write(root, "randseed.fullstack.json", JSON.stringify({
      backend: { runtime: runtime ?? `nodejs-${major}`, entrypoint: "build/server.mjs" },
      room: { allocationPolicy: "matchmaking" },
    }));
    write(root, "build/server.mjs", gameSource(behavior, calls));
  }
  commit(root);
  return {
    run(expected, flags = [], cli = CLI) {
      const result = spawnSync(process.execPath, [cli, "preflight", "--json", ...flags], {
        cwd: root, env: { ...process.env, FIXTURE_LOBBY_SECRET: SECRET }, encoding: "utf8", timeout: 30_000,
      });
      assert.equal(result.stderr, "");
      assert.ok(!result.stdout.includes(SECRET) && !result.stdout.includes(PLAYER_ID), "The report contains fixture data");
      assert.equal(result.status, expected, result.error?.message ?? result.stdout);
      return JSON.parse(result.stdout);
    },
    count() {
      return existsSync(calls) ? readFileSync(calls, "utf8").length : 0;
    },
  };
}
