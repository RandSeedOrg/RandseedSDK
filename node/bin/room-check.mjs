#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { isRecord, validateGameManifest, validateMatchConfig } from "../dist/validators.js";
import { validateGameResult, validateGameStateResult, validateGameTickResult } from "../dist/contract-validation.js";
import { validateGuardedActions } from "../dist/room-authority.js";
import { gameplayManifestMatches } from "./quality-gameplay.mjs";
import { probeLobbyEntry } from "./quality-lobby-entry.mjs";

const TIMEOUT_MS = 15_000;
const TARGET = "Target host UNVERIFIED.";
const PERSISTENCE_GUIDANCE =
  "For games using platform.data, required host setting GAME_DATA_STORE_ENABLED=true is UNVERIFIED. " +
  "Release acceptance requires verified host configuration and readback after a restart and a new release. " +
  "Data kept only in room memory can be lost.";
class CheckFailure extends Error {}

function requireCheck(ok, reason) {
  if (!ok) throw new CheckFailure(reason);
}

function readConfig() {
  const { RANDSEED_GAME_ID: gameId, PORT: port = "8080" } = process.env;
  requireCheck(gameId && /^[A-Za-z0-9_-]{1,64}$/.test(gameId), "set a valid local RANDSEED_GAME_ID");
  requireCheck(/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535, "invalid PORT");
  return { gameId, port: Number(port) };
}

function readFixture(gameId, manifest) {
  const config = {
    gameId, matchId: randomUUID(), matchSeq: 1, tickRateHz: manifest.tickRateHz,
    players: JSON.parse(process.env.PREFLIGHT_PLAYERS ?? '["seat-a","seat-b"]'),
    options: JSON.parse(process.env.PREFLIGHT_OPTIONS ?? "{}"),
  };
  validateMatchConfig(config);
  requireCheck(config.players.length >= manifest.minPlayers && config.players.length <= manifest.maxPlayers,
    "fixture roster is outside manifest bounds");
  return config;
}

function requireResultRoster(result, matchId, assignedPlayers) {
  for (const event of result.resultUnits ?? []) {
    requireCheck(event.matchId === matchId
      && event.participants.every(player => assignedPlayers.has(player.playerId)),
    "result unit roster mismatch");
  }
}

async function integrate(call, config, isPrivate) {
  const { players, matchId, tickRateHz } = config;
  const assignedPlayers = new Set(players);
  async function transition(route, body, roster) {
    const result = await call(route, body);
    if (route === "/tick") {
      validateGameTickResult(result, [], roster, isPrivate);
      requireResultRoster(result, matchId, assignedPlayers);
      const outcome = await call("/isGameOver", { state: result.state });
      validateGameResult(outcome);
      requireResultRoster(outcome, matchId, assignedPlayers);
    } else {
      validateGameStateResult(result, roster, isPrivate);
      requireResultRoster(result, matchId, assignedPlayers);
    }
    return result.state;
  }

  let state = await transition("/init", config, players);
  const initialized = state;
  const tick = (number, roster = isPrivate ? players : undefined) => transition("/tick", {
    ctx: { tick: number, inputs: [], elapsedSeconds: number / tickRateHz }, state, players: roster,
  }, roster);
  const membership = (route, playerId, roster) =>
    transition(route, { playerId, state, players: roster }, roster);

  state = await tick(1);
  let active = players;
  if (isPrivate) {
    const [playerId, ...remaining] = players;
    state = await membership("/onPlayerLeave", playerId, remaining);
    active = [...remaining, playerId];
    state = await membership("/onPlayerJoin", playerId, active);
  }
  for (const [index, playerId] of active.entries()) {
    state = await membership("/onPlayerLeave", playerId, isPrivate ? active.slice(index + 1) : undefined);
  }
  if (isPrivate) await tick(2, []);
  return initialized;
}

function requestLocal(port, route, body, signal) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port, path: route, agent: false, signal,
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
    }, resolve);
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

function guardManifestEvidence(manifest) {
  if (!isRecord(manifest)) return "unobserved";
  try {
    validateGuardedActions(manifest);
  } catch {
    return "mismatch";
  }
  if (manifest.guardedHumanActionsVersion === 2) return "v2";
  return Object.hasOwn(manifest, "guardedHumanActions") ? "legacy" : "mismatch";
}

function checkManifest(manifest, preflight) {
  const evidence = preflight && guardManifestEvidence(manifest);
  if (evidence && evidence !== "v2") console.log(`GUARD MANIFEST ${evidence}`);
  validateGameManifest(manifest);
  if (evidence === "v2") {
    const actions = preflight.guardV2 ? ` ${JSON.stringify(manifest.guardedHumanActions)}` : "";
    console.log(`GUARD MANIFEST v2${actions}`);
  }
  requireCheck(!preflight?.gameplay || gameplayManifestMatches(preflight.gameplay, manifest), "gameplay profile mismatch");
  const isPrivate = manifest.playerViewMode === "private";
  requireCheck(!isPrivate || manifest.activeRosterVersion === 1, "private readiness requires activeRosterVersion: 1");
  return isPrivate;
}

async function reportLobbyEntry(preflight, call, config, initialized) {
  if (preflight?.lobbyEntry !== true) return;
  const evidence = await probeLobbyEntry(call, config, initialized);
  console.log(`LOBBY ENTRY ${evidence}`);
}

async function main() {
  const [, , command, ...args] = process.argv;
  let stage = "configuration";
  let reason = "invalid local configuration";
  try {
    const internalPreflight = command === "integration" && args.length === 1 && args[0] === "--preflight-stdin";
    requireCheck(["doctor", "validate", "integration"].includes(command) && (!args.length || internalPreflight),
      "usage: randseed-room <doctor|validate|integration>");
    const preflight = internalPreflight ? JSON.parse(readFileSync(0, "utf8")) : null;
    const { gameId, port } = readConfig();
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const call = async (route, body) => {
      stage = route;
      reason = "request failed, timed out, or returned invalid JSON";
      const response = await requestLocal(port, route, body, signal);
      if (response.statusCode !== 200) {
        response.destroy();
        throw new CheckFailure(`HTTP ${response.statusCode}`);
      }
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      const result = JSON.parse(Buffer.concat(chunks));
      reason = "response violates the Room Host contract";
      return result;
    };

    const health = await call("/health");
    requireCheck(isRecord(health) && health.status === "ok" && health.gameId === gameId, "health status or game identity mismatch");
    if (command !== "doctor") {
      const manifest = await call("/manifest");
      const isPrivate = checkManifest(manifest, preflight);
      if (command === "integration") {
        stage = "configuration";
        reason = "invalid PREFLIGHT_PLAYERS or PREFLIGHT_OPTIONS";
        const config = readFixture(gameId, manifest);
        const initialized = await integrate(call, config, isPrivate);
        await reportLobbyEntry(preflight, (route, body) => requestLocal(port, route, body, signal), config, initialized);
      }
    }
    console.log(`PASS LOCAL ${command}. ${TARGET}`);
    console.log(PERSISTENCE_GUIDANCE);
  } catch (error) {
    console.error(`FAIL LOCAL ${stage} (${error instanceof CheckFailure ? error.message : reason}). ${TARGET}`);
    process.exitCode = 1;
  }
}

await main();
