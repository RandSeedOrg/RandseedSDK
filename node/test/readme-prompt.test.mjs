import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const repository = new URL("../../", import.meta.url);
const publicDocs = "https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/";
const docPaths = [
  "protocol/game-integration/SKILL.md",
  "protocol/sdk-integration-self-check-prompt.md",
  "protocol/room-host-v1.md",
  "protocol/game-data-v1.md",
  "docs/sdk-interface-levels.md",
  "protocol/room-preflight.md",
  "protocol/quality/README.md",
];
const browserDocs = "https://registry.npmjs.org/@randseed%2fgame-sdk";

function readReadmePrompt() {
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  const blocks = [...readme.matchAll(/^```text[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
  assert.equal(blocks.length, 1, "The README should have one plain-text copy block");
  return blocks[0][1];
}

test("the README prompt carries its instructions and docs when copied", () => {
  const prompt = readReadmePrompt();
  const links = new Set(prompt.match(/https:\/\/\S+/g));
  for (const path of docPaths) {
    const link = new URL(path, publicDocs).href;
    assert.ok(links.has(link), `Missing complete URL in the prompt: ${link}`);
    assert.ok(statSync(new URL(path, repository)).isFile(), `Missing SDK doc: ${path}`);
  }
  assert.ok(links.has(browserDocs), "Missing the npm browser SDK docs URL");

  assert.match(prompt, /\b(?:implement|integrate)\b/i);
  assert.match(prompt, /\b(?:run|execute)\b\s+(?:\w+\s+)*(?:checks|tests)\b/i);
  assert.match(prompt, /\brestart\b/i);
  assert.match(prompt, /\brelease\b/i);
});

test("the README prompt distinguishes the Guard v2 layers and opt-ins", () => {
  const prompt = readReadmePrompt();
  assert.match(prompt, /^- Browser\..*data\.actionGuard[\s\S]*?RoomClient\.sendAction/m);
  assert.match(prompt, /observationProtocol: 2\).*separate opt-in/);
  assert.match(prompt, /^- Server SDK\.[\s\S]*?serverTimeMs[\s\S]*?guardedHumanActionsVersion: 2/m);
  assert.match(prompt, /^- Play Worker\.[\s\S]*?deployed Worker[\s\S]*?installed Server SDK/m);
  assert.match(prompt, /^- Game server\.[\s\S]*?original guard[\s\S]*?before mutation/m);
});

test("the README prompt recommends one default preflight and an explicit audit mode", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.equal([...prompt.matchAll(/\brandseed preflight\b/g)].length, 1);
  assert.match(prompt, /In Implement mode, run randseed preflight .*committed HEAD through packaging/);
  assert.match(prompt, /In Audit mode, add --read-only to inspect current files/);
  assert.match(prompt, /reported fixes .*confirmed failures, warnings, and skipped checks/);
  assert.match(prompt, /commit the changes and rerun the same command/);
});

test("the README prompt includes v19 browser rules and clean lockfile repair", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  for (const pattern of ["window.top", "top.location", "parent.location", "window.parent"]) {
    assert.ok(prompt.includes(pattern), `Missing v19 shell escape pattern ${pattern}`);
  }
  assert.match(prompt, /includes bundled dependencies and the browser SDK/);
  assert.match(prompt, /clean checkout without node_modules.*npm install --package-lock-only --ignore-scripts.*run npm ci/);
  assert.match(prompt, /In Audit mode, review existing results and artifacts/);
});

test("the README prompt asks for actual local scenario evidence when configured", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /offline source and npm warnings.*before installing game dependencies/);
  assert.match(prompt, /randseed\.quality\.json.*counted assertions to the game's implementation/);
  assert.match(prompt, /synthetic data and offline doubles/);
  assert.match(prompt, /missing, skipped or assertion-free coverage UNVERIFIED/);
  assert.match(prompt, /Verify production dependencies and the target host separately/);
});

test("the copyable prompt guides new games and repairs with a pinned CLI and real test evidence", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Implement mode for a new game or authorized repair/);
  assert.match(prompt, /Audit mode to report findings without editing/);
  assert.match(prompt, /pin its exact reviewed head commit.*CLI and the docs from that immutable checkout/);
  assert.match(prompt, /node \/path\/to\/reviewed-sdk\/node\/bin\/randseed\.mjs preflight.*--read-only.*--json/);
  assert.match(prompt, /static game can ship a browser export with no room or server/);
  assert.match(prompt, /Browser, Node, and Rust requirements only when the game uses that SDK or server technology/);
  assert.match(prompt, /room, persistence, guardV2, purchases, statistics, and sdk/);
  assert.match(prompt, /assert\.ok, assert\.equal, and assert\.deepEqual/);
  const example = prompt.match(/\{"version":1[^}]+\}/)?.[0];
  assert.deepEqual(JSON.parse(example), { version: 1, capabilities: ["statistics"], scenarios: ["assets"] });
  for (const scenario of ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"]) {
    assert.ok(prompt.includes(`(${scenario})`), `Missing scenario ${scenario}`);
  }
  assert.match(prompt, /deliberately broken implementation fails the same assertions.*without weakening tests or workflow validation.*committed HEAD/);
  assert.match(prompt, /copied synthetic example alone leaves game-specific evidence UNVERIFIED/);
});

test("both prompts guide SDK upgrades, Guard v2 checks, and limited access", () => {
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = selfCheck.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");

  for (const copy of [readReadmePrompt(), quote.replace(/^> /gm, "")]) {
    const prompt = copy.replace(/\s+/g, " ");
    assert.match(prompt, /Implement mode.{0,40}Node Server SDK lacks a required capability/i);
    assert.match(prompt, /reviewed compatible full Git commit SHA is available.*lockfile.*rebuild.*verify/i);
    assert.match(prompt, /read-only.*Audit|Audit.*read-only/i);
    assert.match(prompt, /whether the game needs Guard v2/);
    assert.match(prompt, /\bUNVERIFIED\b.*\bN\/A\b/);
    assert.match(prompt, /cannot access.*a shell.*target host.*continue.*\bUNVERIFIED\b/);
  }
});

test("both prompts carry the document channel prerequisites and artifact check", () => {
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = selfCheck.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");
  for (const copy of [readReadmePrompt(), quote.replace(/^> /gm, "")]) {
    const prompt = copy.replace(/\s+/g, " ");
    assert.match(prompt, /document channel.{0,110}Play Worker and Player Shell/);
    assert.match(prompt, /RuntimeClient\.connect\(\)/);
    assert.match(prompt, /before enabling.{0,100}host advertises.{0,30}required capability/i);
    assert.match(prompt, /keep.{0,30}controls unavailable[^.]*capability is missing[^.]*CAPABILITY_UNAVAILABLE/i);
    assert.match(prompt, /HOST_UNAVAILABLE/);
    assert.match(prompt, /browser artifact scan/);
  }
});

test("the browser interface inventory requires verifying Shell capabilities for opted-in controls", () => {
  const inventory = readFileSync(new URL("docs/sdk-interface-levels.md", repository), "utf8");
  const prerequisite = inventory.split("\n").find((line) => line.startsWith("| Shell capability verification |"));
  assert.ok(prerequisite, "Missing the Shell capability verification prerequisite");
  assert.match(prerequisite, /\*\*Required\*\*.*opted-in/);
  assert.match(prerequisite, /after connecting.*before enabling/i);
  assert.match(prerequisite, /capability is missing.*control unavailable.*CAPABILITY_UNAVAILABLE/);
  assert.match(inventory, /^\| `RuntimeClient\.getCapabilities\(\)` \| \*\*Recommended\*\*/m);
});

test("the browser upgrade guide gates fullscreen and accounts for a decline", () => {
  const readme = readFileSync(new URL("README.md", repository), "utf8").replace(/\s+/g, " ");
  assert.match(readme, /getCapabilities\(\)\.includes\("display\.requestFullscreen"\)/);
  assert.match(readme, /display\.requestFullscreen\(\).{0,160}declined request/);
});
