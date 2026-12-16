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
];
const browserDocs = "https://registry.npmjs.org/@randseed%2fgame-sdk";

test("the README prompt carries its instructions and docs when copied", () => {
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  const blocks = [...readme.matchAll(/^```text[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
  assert.equal(blocks.length, 1, "The README should have one plain-text copy block");

  const [, prompt] = blocks[0];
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
