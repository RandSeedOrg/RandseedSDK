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
const gitInstall = 'npm install --save-exact "git+https://github.com/RandSeedOrg/RandseedSDK.git#${sdk_sha}"';
const gitGuard = 'test -n "${sdk_dir:-}" && test -n "${sdk_sha:-}" && test "$(git -C "$sdk_dir" rev-parse --verify \'HEAD^{commit}\')" = "$sdk_sha" &&';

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

test("the README prompt gives the same default preflight through each supported installation", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /In Implement mode, run the selected CLI .*committed HEAD through packaging/);
  assert.match(prompt, /\.\/node_modules\/\.bin\/randseed preflight/);
  assert.match(prompt, /After an official public release .*verify the registry release, then use npx --yes @randseed\/cli@latest preflight/);
  assert.match(prompt, /npm --prefix "\$sdk_dir" ci --ignore-scripts && npm --prefix "\$sdk_dir" run build && node "\$sdk_dir\/node\/bin\/randseed\.mjs" preflight/);
  assert.match(prompt, /In Audit mode, use only an already available trusted local CLI and add --read-only to inspect current files/);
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
  assert.match(prompt, /offline source and dependency warnings.*before installing game dependencies/);
  assert.match(prompt, /randseed\.quality\.json.*counted assertions to the game's implementation/);
  assert.match(prompt, /synthetic data and offline doubles/);
  assert.match(prompt, /missing, skipped or assertion-free coverage UNVERIFIED/);
  assert.match(prompt, /Verify production dependencies and the target host separately/);
});

test("the copyable prompt guides new games and repairs with reproducible installs and real test evidence", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Implement mode for a new game or authorized repair/);
  assert.match(prompt, /Audit mode to report findings without editing/);
  assert.match(prompt, /CLI and docs from the same reviewed SDK commit/);
  assert.ok(prompt.includes(gitInstall));
  assert.match(prompt, /lockfile resolves the official Git root to that same full commit SHA/);
  assert.match(prompt, /use npm ci for normal validation of the reviewed lock/);
  assert.match(prompt, /Cargo\.lock.*cargo build --locked/);
  assert.match(prompt, /online play is required and the count is unspecified, allow one player to start and others to join later/);
  assert.doesNotMatch(prompt, /pull\/\d+|\b[0-9a-f]{40}\b/);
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

test("Git SDK discovery and review precede every install or intentional refresh", () => {
  const nodeGuide = readFileSync(new URL("node/README.md", repository), "utf8");
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  for (const source of [nodeGuide, readme]) {
    const text = source.replace(/\s+/g, " ");
    assert.match(text, /sdk_sha= sdk_dir="\$\(mktemp -d\)" && git clone --no-checkout --single-branch --branch main https:\/\/github\.com\/RandSeedOrg\/RandseedSDK\.git "\$sdk_dir" &&/);
    assert.match(text, /rev-parse --verify 'refs\/remotes\/origin\/main\^\{commit\}'.*Stop.*review.*prepare and build scripts.*package-lock\.json.*npm install --save-exact/);
    assert.ok(text.includes(gitGuard + " " + gitInstall));
    const commands = source.match(/^\s*npm install.*RandSeedOrg\/RandseedSDK\.git.*$/gm);
    assert.equal(commands?.length, 1);
    assert.ok(commands[0].trim().startsWith(gitInstall));
    assert.doesNotMatch(source, /npm update @randseed\/server-sdk|npm install --prefix "\$sdk_dir" --no-save/);
  }
});

test("the CLI fallback builds within the exact reviewed checkout", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.ok(prompt.includes(gitGuard + ' git -C "$sdk_dir" checkout --detach "$sdk_sha" &&'));
  assert.match(prompt, /status --porcelain\)" && test -z "\$sdk_status" && npm --prefix "\$sdk_dir" ci --ignore-scripts && npm --prefix "\$sdk_dir" run build && node "\$sdk_dir\/node\/bin\/randseed\.mjs" preflight/);
});

test("both prompts guide SDK upgrades, Guard v2 checks, and limited access", () => {
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = selfCheck.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");

  for (const copy of [readReadmePrompt(), quote.replace(/^> /gm, "")]) {
    const prompt = copy.replace(/\s+/g, " ");
    assert.match(prompt, /Implement mode.{0,110}Node (?:backend|Server SDK)/i);
    assert.match(prompt, /Node Server SDK lacks a required capability.*rebuild.*verify installed and packaged/i);
    assert.match(prompt, /lockfile.*(?:full commit SHA|exact commit resolved)/i);
    assert.match(prompt, /official public release.*npx --yes @randseed\/cli@latest preflight/i);
    assert.match(prompt, /read-only.*Audit|Audit.*read-only/i);
    assert.match(prompt, /whether the game needs Guard v2/);
    assert.match(prompt, /\bUNVERIFIED\b.*\bN\/A\b/);
    assert.match(prompt, /cannot access.*a shell.*target host.*continue.*\bUNVERIFIED\b/);
  }
});

test("linked guides also require review before npm installation or update", () => {
  const read = path => readFileSync(new URL(path, repository), "utf8").replace(/\s+/g, " ");
  const selfCheck = read("protocol/sdk-integration-self-check-prompt.md");
  assert.match(selfCheck, /Review the exact commit before npm installation.*Install only that full > reviewed SHA/);
  assert.match(selfCheck, /Review the exact official Git commit before installing or intentionally updating/);
  const inventory = read("docs/sdk-interface-levels.md");
  assert.match(inventory, /review the exact commit before any install or update.*Use its full SHA for the install/);
  assert.match(inventory, /existing default-branch declarations, verify the matching official source and exact commit in the lockfile/);
  assert.match(read("protocol/game-integration/SKILL.md"), /discover and review the exact Git commit before running npm/);
});

test("both prompts carry the document channel prerequisites and artifact check", () => {
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = selfCheck.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");
  for (const copy of [readReadmePrompt(), quote.replace(/^> /gm, "")]) {
    const prompt = copy.replace(/\s+/g, " ");
    assert.match(prompt, /document channel.{0,110}Play Worker and Player Shell/);
    assert.match(prompt, /RuntimeClient\.connect\(\)/);
    assert.match(prompt, /npm view @randseed\/game-sdk dist-tags --json/);
    assert.match(prompt, /npm install --save-exact @randseed\/game-sdk@latest/);
    assert.match(prompt, /compatible version (?:when|if) latest is unsuitable/);
    assert.match(prompt, /trusted checkout of the reviewed candidate/);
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

test("the browser audit guide covers capability gating and failed requests", () => {
  const guide = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const browser = guide.split("### 2. Audit the browser Game SDK")[1].split("### 3.")[0].replace(/\s+/g, " ");
  assert.match(browser, /verify each capability required by an opted-in Shell feature before enabling its controls/);
  assert.match(browser, /handles `CAPABILITY_UNAVAILABLE` if a request is refused/);
});

test("the README keeps one visible copy action and its established links", () => {
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  const opening = readme.split("## What the SDKs let you build")[0];
  assert.match(opening, /^# RandSeed SDKs\n/);
  assert.match(opening, /\n## Integrate the RandSeed SDK to Publish a Game\n\n\*\*Copy the prompt\*\* and paste it after your game description[\s\S]*?\n\n```text\n/);
  assert.doesNotMatch(opening, /<details\b/i);
  for (const alias of ["supported-server-languages--fixed-runtimes", "upgrade-the-browser-sdk-for-the-player-shell",
    "integrate-a-randseed-game-with-ai", "deployment-preflight", "run-the-cli-from-the-game-root"]) {
    assert.ok(opening.includes(`id="${alias}"`));
  }
});
