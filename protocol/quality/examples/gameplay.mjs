import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createGameplayAction } from "@randseed/game-sdk";
import { gameplayManifest, matchesGameplayAction } from "@randseed/server-sdk";

// In a test project with both reviewed SDKs installed, copy this example and
// protocol/gameplay-cases.json at their original relative paths. Run
// node protocol/quality/examples/gameplay.mjs to exercise the offline sample.
const { profiles } = JSON.parse(readFileSync(new URL("../../gameplay-cases.json", import.meta.url), "utf8"));
const sampleAdapter = Symbol.for("randseed.quality.sample-adapter");

function verifyProfiles(check) {
  for (const { config, manifest, examples } of profiles) {
    check.deepEqual(gameplayManifest(config), manifest);
    for (const { name, fields, guard, data } of examples) {
      const input = createGameplayAction(config, name, fields, guard);
      check.deepEqual(input, data);
      check.equal(matchesGameplayAction(config, name, input, guard), true);
    }
  }
}

function verifyBoard(check) {
  const { config, examples: [move] } = profiles.find(profile => profile.config.gameplayMode === "state-based");
  const board = { turn: 7, side: "w", applied: 0 };
  const deadlineMs = 200;
  const guardFromBoard = () => `turn:${board.turn}.${board.side}-${board.applied}`;

  function applyMove(input, { serverTimeMs }) {
    if (!Number.isSafeInteger(serverTimeMs) || serverTimeMs >= deadlineMs) return "expired";
    if (input.type !== "move" || !matchesGameplayAction(config, "move", input, guardFromBoard())) return "rejected";
    board.turn += 1;
    board.side = "b";
    board.applied += 1;
    return "applied";
  }

  const sameFrame = { tick: 10, serverTimeMs: 100 };
  check.equal(guardFromBoard(), move.guard);
  const original = createGameplayAction(config, move.name, move.fields, move.guard);
  check.equal(applyMove(original, sameFrame), "applied");
  const afterFirstMove = { ...board };
  check.equal(applyMove(original, sameFrame), "rejected", "A previous turn's guard is rejected even in the same tick");
  check.deepEqual(board, afterFirstMove);

  const late = createGameplayAction(config, move.name, move.fields, guardFromBoard());
  check.equal(applyMove(late, { ...sameFrame, serverTimeMs: deadlineMs }), "expired", "Wall deadline wins before guard validation");
  check.deepEqual(board, afterFirstMove);
}

// This is a local demonstration. A passing sample must remain unverified
// when used from a CLI scenario because it has no binding to the user's game.
export default function verifyGameplaySample({ assert: check }) {
  if (globalThis[sampleAdapter] === false) globalThis[sampleAdapter] = true;
  verifyProfiles(check);
  verifyBoard(check);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyGameplaySample({ assert });
  console.log("Gameplay sample passed for state-based, real-time, and hybrid profiles. Your game and target host remain unverified.");
}
