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
  "protocol/quality/payments.md",
  "protocol/payment-grant-v1.md",
  "protocol/gameplay.md",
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
  assert.match(prompt, /\brestart\b/i);
  assert.match(prompt, /\brelease\b/i);
});

test("the README prompt requires dedicated offline evidence for purchases", () => {
  const prompt = readReadmePrompt();
  assert.match(prompt, /purchases capability and payments scenario/);
  assert.match(prompt, /production purchase and\s+fulfillment handlers/);
  assert.match(prompt, /platform\.data\.commitPaymentGrant in Node or\s+commit_payment_grant/);
  assert.match(prompt, /inventory projection\. A local\s+pass covers the supplied emulator/);
  assert.match(prompt, /committed/);
  const qualityGuide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8");
  assert.match(qualityGuide, /For ordinary script scenarios, the SDK runner calls/);
  assert.match(qualityGuide, /For `payments`, the CLI only parses the static descriptor/);
});

test("the README prompt selects gameplay profiles with verified prerequisites", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Optionally declare randseed\.gameplay\.json.*state-based if a late action stays valid while game state and deadlines allow it, real-time if input must match the current tick, or hybrid for both/);
  assert.match(prompt, /installed Browser SDK exports createGameplayAction/);
  assert.match(prompt, /reviewed Server SDK, CLI and target host support the selected profile.*Mark missing support UNVERIFIED/);
  assert.match(prompt, /Use createGameplayAction on selected inputs/);
  assert.match(prompt, /data\.action against dispatch and the state-based data\.actionGuard against the authoritative guard even at the current tick/);
  assert.match(prompt, /Test clocks and receipts with game-bound tests/);
  assert.match(prompt, /Migrate only selected gameplay actions\. Preserve unrelated claim, purchase, and fulfillment routes, identifiers, guards, and receipts/);
  assert.match(prompt, /Review existing guarded manifest policies before changing admission/);
  assert.match(prompt, /preserve its type and guard and send data\.action.*installed SDK and existing manifest/);
});

test("the gameplay clock example uses counted scenario assertions", () => {
  const guide = readFileSync(new URL("protocol/gameplay.md", repository), "utf8");
  const example = guide.match(/^```js\r?\n(import \{ runGameClockScenario \}[\s\S]*?)^```$/m);
  assert.ok(example, "Missing the documented clock scenario");
  const countedMethods = new Set(["ok", "equal", "deepEqual"]);
  const calls = [...example[1].matchAll(/\bassert\.(\w+)\s*\(/g)];
  assert.ok(calls.length, "The scenario needs counted assertions");
  for (const [, method] of calls) {
    assert.ok(countedMethods.has(method), `The scenario worker does not provide assert.${method}`);
  }
});

test("the README requires Room evidence and links the Guard v2 checks", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /connected status and an authoritative snapshot after joining or reconnecting/);
  assert.match(prompt, /Discard old connection events and scope private views to each seat/);
  assert.match(prompt, /HTTP 202 queues input\. Mark completion only after a matching applied receipt/);
  assert.match(prompt, /Clear pending on rejection or timeout, retain the action ID for reconciliation, and never blindly replay unresolved writes/);
  assert.match(prompt, /Use serverTimeMs to expire phases before validation/);
  assert.match(prompt, /Enable Guard v2 only when needed and verified on the deployed Play Worker and installed Server SDK/);
  const guide = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const guard = guide.split("- **Guarded actions.**")[1].split("- Do not expose")[0].replace(/\s+/g, " ");
  assert.match(guard, /Browser.*data\.actionGuard.*RoomClient\.sendAction/);
  assert.match(guard, /observationProtocol: 2.*separate opt-in/);
  assert.match(guard, /Server SDK.*guardedHumanActionsVersion: 2.*serverTimeMs.*live and replay/);
  assert.match(guard, /Play Worker.*older-tick admission.*deployed Worker and installed Server SDK compatibility/);
  assert.match(guard, /Game server.*original guard.*before mutation.*no side effects/);
});

test("the wallet prompt and guide require authoritative recovery with original operation identity", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Wallet-dependent actions require verified authoritative balance/);
  assert.match(prompt, /stale or exhausted reads during pending writes.*net-zero batch cleanup.*unrelated actions/);
  const guide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8").replace(/\s+/g, " ");
  assert.match(guide, /Reconcile an unknown outcome with the original operation identity/);
  assert.match(guide, /Exercise authoritative rejection even if the UI disables the action/);
  assert.match(guide, /verifyWalletRecovery\(context, createWalletDriver\(\)\)/);
  assert.match(guide, /A revision-only write does not count as a balance change/);
});

test("Room startup guidance uses an explicit entry policy and target protocol", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Auto-join only an explicitly shared room after authorization/);
  assert.match(prompt, /For separate tables or duels, connect after the player chooses to join/);
  assert.match(prompt, /Set numeric observationProtocol: 2 on RoomClient for verified v2 targets/);
  assert.match(prompt, /Warm only prepares a container\. Disconnect on exit/);

  const protocol = readFileSync(new URL("protocol/room-host-v1.md", repository), "utf8");
  const startup = protocol.split("### Startup and browser migration")[1].split("### Disconnect and reconnect")[0].replace(/\s+/g, " ");
  assert.match(startup, /host that requires browser Observation v2.*numeric `observationProtocol: 2`/);
  assert.match(startup, /At a verified v1 host, omit the option and use a browser SDK with first-observation ACK support/);
  assert.match(startup, /Both browser protocols use Room Host HTTP v1, Session Stream v1/);
  assert.doesNotMatch(startup, /isolated Dev Preview/i);
});

test("the README prompt requires full preflight on trusted committed code", () => {
  const prompt = readReadmePrompt();
  const instructions = prompt.replace(/\s+/g, " ");
  assert.match(prompt, /^npx --yes @randseed\/cli@latest preflight$/m);
  assert.match(instructions, /Implement the requested changes and commit them when authorized/);
  assert.match(instructions, /Node\.js requirements of the CLI and game dependencies/);
  assert.match(instructions, /Node\.js version in your deployment workflow to reproduce its build/);
  assert.match(instructions, /opted-in Node\.js Room probe.*matches backend\.runtime/);
  assert.match(instructions, /runs game scripts from committed HEAD in a temporary copy/);
  assert.match(instructions, /trusted game root on Linux with Git, tar and no production credentials/);
  assert.match(instructions, /continue authorized implementation where possible/);
  assert.match(instructions, /Report full preflight as UNVERIFIED, name the blocker/);
  assert.doesNotMatch(prompt, /--read-only|\baudit\b|\bimplement mode\b/i);
});

test("the README and linked inventory call for the final browser scan", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /deployment workflow's final browser scan, including SDK, vendor and lazy chunks/);
  const inventory = readFileSync(new URL("docs/sdk-interface-levels.md", repository), "utf8");
  const rule = inventory.split("\n").find(line => line.startsWith("| v19 browser runtime artifact validation |"));
  assert.ok(rule, "Missing v19 browser artifact guidance");
  for (const pattern of ["window.top", "top.location", "parent.location", "window.parent"]) {
    assert.ok(rule.includes(pattern), `Missing v19 shell escape pattern ${pattern}`);
  }
  assert.match(rule, /including SDK and other vendor code/);
  assert.match(rule, /blocked pattern fails artifact validation/);
});

test("the README and inventory describe Open Room allocation and browser evidence", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /deployment workflow supports room\.allocationPolicy in randseed\.fullstack\.json, prefer "open" for Open Room/);
  assert.match(prompt, /Use "matchmaking" for match-based grouping\. Preserve explicit policies and legacy behavior/);
  assert.match(prompt, /test maxPlayers \+ 1 identities on the target host.*extra player joins a new room.*existing player rejoins their original room/);
  assert.match(prompt, /official RoomClient membership transport in a module linked from root index\.html as an entry or modulepreload/);

  const inventory = readFileSync(new URL("docs/sdk-interface-levels.md", repository), "utf8");
  const allocation = inventory.split("\n").find(line => line.startsWith("| `randseed.fullstack.json` `room.allocationPolicy` |"));
  const transport = inventory.split("\n").find(line => line.startsWith("| Open Room browser membership transport |"));
  assert.match(allocation, /\*\*Optional\*\*.*Prefer `"open"`.*Static games.*selects `"open"` in v19/);
  assert.match(transport, /\*\*Required\*\*.*including implicit Open/);
  assert.match(transport, /Read-only preflight cannot establish this evidence/);
});

test("the copyable prompt preserves the game's scope and evidence boundaries", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /^Integrate RandSeed into the game described above\./);
  assert.match(prompt, /online play has no specified count, let one player start and others join/);
  assert.match(prompt, /Static games can ship without a server/);
  assert.match(prompt, /Select only needed capabilities/);
  assert.doesNotMatch(prompt, /pull\/\d+|\b[0-9a-f]{40}\b/);
  assert.match(prompt, /randseed\.quality\.json scenarios to game code with counted assertions and synthetic data/);
  assert.match(prompt, /Mark missing evidence UNVERIFIED/);
  assert.match(prompt, /Verify Room startup and reconnect in authorized Preview separately\. Do not deploy or publish/);
});

test("the Room observation guide requires action before accepting local evidence", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /A required source or Room observation check can stay UNVERIFIED even when selected tests pass\. That blocks acceptance/);
  assert.match(prompt, /Fix the reported source, add game-bound assertions, commit, and rerun the same preflight/);
  const quality = readFileSync(new URL("protocol/quality/README.md", repository), "utf8").replace(/\s+/g, " ");
  assert.match(quality, /Both build and read-only mode report declared target evidence/);
  assert.match(quality, /ROOM_OBSERVATION_TARGET_UNVERIFIED` \| `UNVERIFIED` and exit 2 if no check fails/);
  assert.match(quality, /SOURCE_ROOM_OBSERVATION_REVIEW.*reported file and constructor line/);
  assert.match(quality, /Commit the fix and rerun the same preflight/);
  assert.match(quality, /PASS` for the inspected local constructor options.*Use authorized Preview to verify the served bundle/);
});

test("Room Observation target declarations use exact numeric examples", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /verified target in randseed\.quality\.json using targetObservationProtocol: 2 for v2 or 1 for legacy v1/);
  assert.match(prompt, /Omit the RoomClient observationProtocol option for verified v1 hosts\. Fix conflicting code/);
  const guide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8");
  const examples = [...guide.matchAll(/\x60(\{"version":1,"targetObservationProtocol":[12]\})\x60/g)];
  assert.deepEqual(examples.map(([, source]) => JSON.parse(source)), [
    { version: 1, targetObservationProtocol: 2 },
    { version: 1, targetObservationProtocol: 1 },
  ]);
  const text = guide.replace(/\s+/g, " ");
  assert.match(text, /ROOM_OBSERVATION_TARGET_MISMATCH` \| `FAIL` and exit 1 for a proven conflict/);
  assert.match(text, /Without a declaration, preflight still reports `ROOM_OBSERVATION_TARGET_UNVERIFIED`/);
  assert.match(text, /local gameplay remains unverified/i);
});

test("the prompt and guide describe supported optional Room profile fields", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /When showing Room players, prefer public roster displayName and avatarUrl/);
  assert.match(prompt, /Match self by RoomClient allocation\.playerId\. Use fallbacks when unavailable/);
  assert.match(prompt, /Count only the current roster and clear stale profile UI on session changes/);

  const guide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8").replace(/\s+/g, " ");
  assert.match(guide, /\x60RoomClient\.allocation\?\.playerId\x60 to \x60RoomPlayer\.playerId\x60/);
  assert.match(guide, /no current-account profile API before Room admission/);
  assert.match(guide, /avoid the retired \x60player\.getProfile\x60/);
  assert.match(guide, /without logging names, avatar URLs, player IDs or credentials/);
});

test("the linked quality guide specifies meaningful scenario evidence", () => {
  const guide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8");
  const example = guide.match(/\x60{3}json\n([\s\S]*?)\n\x60{3}/)[1];
  assert.deepEqual(JSON.parse(example), { version: 1, capabilities: ["persistence"], scenarios: ["cold-start", "version-build"] });
  for (const scenario of ["cold-start", "multi-room", "slow-io", "clock", "assets", "version-build"]) {
    assert.ok(guide.includes("| `" + scenario + "` |"), `Missing scenario ${scenario}`);
  }
  const quality = guide.replace(/\s+/g, " ");
  assert.match(quality, /assert\.ok.*assert\.equal.*assert\.deepEqual/);
  assert.match(quality, /Missing, skipped, timed-out, and assertion-free scenarios cannot pass/);
  assert.match(quality, /QUALITY_SCENARIO_SAMPLE_ONLY.*UNVERIFIED/);
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  assert.match(selfCheck.replace(/\n> /g, " "), /Exercise a deliberate defect with the same test to verify that it fails/);
});

test("Git SDK installation requires the exact reviewed source revision", () => {
  const guide = readFileSync(new URL("node/README.md", repository), "utf8");
  const text = guide.replace(/\s+/g, " ");
  assert.match(text, /sdk_sha= sdk_dir="\$\(mktemp -d\)" && git clone --no-checkout --single-branch --branch main https:\/\/github\.com\/RandSeedOrg\/RandseedSDK\.git "\$sdk_dir" &&/);
  assert.match(text, /rev-parse --verify 'refs\/remotes\/origin\/main\^\{commit\}'.*Stop.*review.*prepare and build scripts.*package-lock\.json.*npm install --save-exact/);
  assert.ok(text.includes(gitGuard + " " + gitInstall));
  const commands = guide.match(/^\s*npm install.*RandSeedOrg\/RandseedSDK\.git.*$/gm);
  assert.equal(commands?.length, 1);
  assert.ok(commands[0].trim().startsWith(gitInstall));
  assert.doesNotMatch(guide, /npm update @randseed\/server-sdk|npm install --prefix "\$sdk_dir" --no-save/);

  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Before npm installs or updates @randseed\/server-sdk, review the official Git commit, scripts, lockfile, and dependencies without executing them/);
  assert.match(prompt, /Install the reviewed full SHA and verify the lock/);
  assert.match(prompt, /Migrate retired npm registry Server SDK dependencies to the official Git repository/);
  assert.match(prompt, /Preflight fails confirmed direct use of the retired registry distribution even without a quality plan/);
  assert.match(prompt, /official SDK source and revision in Cargo\.lock, then run cargo build --locked/);
  assert.doesNotMatch(readReadmePrompt(), /npm (?:install|update) [^\n]*@randseed\/server-sdk|git clone/);
});

test("CLI documentation and the interface inventory describe the required Server SDK source", () => {
  const read = path => readFileSync(new URL(path, repository), "utf8").replace(/\s+/g, " ");
  const cli = read("cli/README.md");
  assert.match(cli, /Both preflight modes report `SERVER_SDK_NPM_DEPRECATED`/);
  assert.match(cli, /Git installation guide.*node\/README\.md#install-from-github/);
  assert.match(cli, /even without a quality plan/);
  const quality = read("protocol/quality/README.md");
  assert.match(quality, /Both preflight modes fail with `SERVER_SDK_NPM_DEPRECATED`/);
  assert.match(quality, /selected npm lockfile still resolves the retired registry archive/);
  assert.match(quality, /Git installation guide.*node\/README\.md#install-from-github/);
  const inventory = read("docs/sdk-interface-levels.md");
  assert.match(inventory, /Direct Node Server SDK dependency source \| \*\*Required\*\*/);
  assert.match(inventory, /SERVER_SDK_NPM_DEPRECATED.*even with no quality plan/);
});

test("the standalone self-check guides SDK upgrades, Guard v2 checks, and limited access", () => {
  const guide = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = guide.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");
  const prompt = quote.replace(/^> /gm, "").replace(/\s+/g, " ");
  assert.match(prompt, /Implement the requested integration changes within the authorized game repository/);
  assert.match(prompt, /Node Server SDK lacks a required capability.*rebuild.*verify installed and packaged/i);
  assert.match(prompt, /lockfile.*(?:full commit SHA|exact commit resolved)/i);
  assert.match(prompt, /official public release.*npx --yes @randseed\/cli@latest preflight/i);
  assert.match(prompt, /Commit the changes when authorized\. Run \.\/node_modules\/\.bin\/randseed preflight on trusted committed HEAD/);
  assert.match(prompt, /cannot run full preflight, continue authorized work where possible\. Report it as UNVERIFIED/);
  assert.doesNotMatch(prompt, /--read-only|\baudit\b|\bimplement mode\b/i);
  assert.match(prompt, /whether the game needs Guard v2/);
  assert.match(prompt, /\bUNVERIFIED\b.*\bN\/A\b/);
  assert.match(prompt, /cannot access.*a shell.*target host.*continue.*\bUNVERIFIED\b/);
});

test("linked implementation guides send blocked environments to trusted full preflight", () => {
  const read = path => readFileSync(new URL(path, repository), "utf8");
  const skill = read("protocol/game-integration/SKILL.md").replace(/\s+/g, " ");
  assert.match(skill, /run the default command on trusted committed `HEAD`/);
  assert.match(skill, /Report full preflight as `UNVERIFIED`, name the blocker/);
  assert.doesNotMatch(skill, /--read-only|\baudit\b|\bimplement mode\b/i);

  const quality = read("protocol/quality/README.md").split("## Choose a Room allocation policy")[0];
  assert.match(quality, /^\.\/node_modules\/\.bin\/randseed preflight$/m);
  assert.match(quality.replace(/\s+/g, " "), /Google AI Studio.*lacks Git.*Report full preflight as `UNVERIFIED`/);
  assert.doesNotMatch(quality, /--read-only|\baudit\b/i);

  const cli = read("cli/README.md");
  assert.match(cli, /^npx --yes @randseed\/cli@latest preflight --json$/m);
  assert.doesNotMatch(cli, /--read-only/);
  assert.doesNotMatch(read("protocol/gameplay.md"), /preflight --read-only/);
});

test("AI integration prompts use grouped findings and preserve check evidence", () => {
  const read = path => readFileSync(new URL(path, repository), "utf8");
  const selfCheck = read("protocol/sdk-integration-self-check-prompt.md").match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(selfCheck);
  for (const text of [readReadmePrompt(), selfCheck.replace(/^> /gm, ""), read("protocol/game-integration/SKILL.md")]) {
    const prompt = text.replace(/\s+/g, " ");
    assert.match(prompt, /scope, revision, and exit status when known/);
    assert.match(prompt, /by category.*priority and blocking status/i);
    assert.match(prompt, /file and line when known.*repair steps.*verification scenarios, tools, and acceptance criteria/i);
    assert.match(prompt, /count each finding once/i);
    assert.match(prompt, /checks and fixes directly/i);
    assert.match(prompt, /Preview separately/);
    assert.doesNotMatch(prompt, /--read-only|\baudit\b/i);
  }

  const qualityGuide = read("protocol/quality/README.md");
  for (const category of ["CODE_RISK", "CONFIG_WARNING", "READ_ONLY_SKIPPED",
    "ENVIRONMENT_BLOCKED", "VALIDATION_REQUIRED", "PREVIEW_REQUIRED"]) {
    assert.ok(qualityGuide.includes(category), `Missing diagnostic category: ${category}`);
  }
  const inventory = read("docs/sdk-interface-levels.md");
  assert.match(inventory, /zero-based `checkIndexes` and `fixIndexes`/);
  assert.match(inventory, /A local `command` is \*\*Optional\*\*/);
});

test("the integration prompt asks for action coverage and genuine history read-back", () => {
  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /classify state-based gameplay, strict-tick gameplay, and other routes/);
  assert.match(prompt, /accepted and stale or rejected inputs.*matching receipts and authoritative effects/);
  assert.match(prompt, /only assigned match players in Result Units/);
  assert.match(prompt, /read back by the authorized player after refresh or restart/);
  assert.match(prompt, /Distinguish failed reads from an empty history/);
  assert.match(prompt, /Mark unresolved coverage UNVERIFIED and report redacted evidence/);
  const guide = readFileSync(new URL("protocol/quality/README.md", repository), "utf8");
  for (const code of ["SOURCE_ROOM_ACTION_COVERAGE", "SOURCE_ROOM_RESULT_ROSTER",
    "QUALITY_ROOM_RESULT_ROSTER_MISMATCH", "SOURCE_ROOM_HISTORY_READBACK"]) {
    assert.ok(guide.includes(code), `Missing coverage diagnostic: ${code}`);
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

test("the prompts carry the document channel prerequisites and artifact check", () => {
  const selfCheck = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const quote = selfCheck.match(/^> .+(?:\r?\n> .+)*/m)?.[0];
  assert.ok(quote, "Missing the self-check prompt");
  const guide = quote.replace(/^> /gm, "").replace(/\s+/g, " ");
  assert.match(guide, /document channel.{0,110}Play Worker and Player Shell/);
  assert.match(guide, /RuntimeClient\.connect\(\)/);
  assert.match(guide, /npm view @randseed\/game-sdk dist-tags --json/);
  assert.match(guide, /npm install --save-exact @randseed\/game-sdk@latest/);
  assert.match(guide, /compatible version (?:when|if) latest is unsuitable/);
  assert.match(guide, /trusted checkout of the reviewed candidate/);
  assert.match(guide, /before enabling.{0,100}host advertises.{0,30}required capability/i);
  assert.match(guide, /keep.{0,30}controls unavailable[^.]*capability is missing[^.]*CAPABILITY_UNAVAILABLE/i);
  assert.match(guide, /HOST_UNAVAILABLE/);
  assert.match(guide, /browser artifact scan/);

  const prompt = readReadmePrompt().replace(/\s+/g, " ");
  assert.match(prompt, /Pin a verified, host-compatible @randseed\/game-sdk release/);
  assert.match(prompt, /Play Worker and Player Shell for document-channel support/);
  assert.match(prompt, /Await RuntimeClient\.connect\(\) and verify capabilities before enabling controls/);
  assert.match(prompt, /Handle refusal or unavailability\. Never access parent or top windows/);
  assert.match(prompt, /Use mocks only in explicit local preview/);
  for (const text of [prompt, guide]) {
    const copied = text.replaceAll("`", "");
    assert.match(copied, /let the SDK resolve the authenticated Shell origin/i);
    assert.match(copied, /Omit RuntimeClientOptions\.hostOrigin/);
    assert.match(copied, /new AgentGameBridge\(gameId, undefined, adapter\).*Agent is enabled/);
    assert.match(copied, /Do not infer the Shell origin or read private host metadata/);
    assert.match(copied, /Starting with @randseed\/game-sdk 0\.19\.0, the constructors reject non-undefined origin values/);
    assert.match(copied, /Room and Archive baseUrl at the default \.\/ to preserve the current Play deployment path/);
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

test("linked hosted game guidance uses managed Shell resolution and retains the Play deployment path", () => {
  const read = (path) => readFileSync(new URL(path, repository), "utf8");
  const skill = read("protocol/game-integration/SKILL.md");
  const selfCheck = read("protocol/sdk-integration-self-check-prompt.md");
  const quality = read("protocol/quality/README.md");
  assert.match(read("README.md"), /game-integration\/SKILL\.md#use-the-managed-shell-origin/);
  assert.match(skill, /omit `RuntimeClientOptions\.hostOrigin` and pass `undefined`/);
  assert.match(skill, /0\.19\.0, TypeScript and the constructors reject every\s+non-`undefined` Shell origin argument/);
  const example = skill.match(/^```js\n([\s\S]*?)^```$/m)?.[1];
  assert.ok(example, "Missing the managed Shell example");
  assert.deepEqual(example.trim().split("\n").filter(line => !line.startsWith("//")), [
    'const runtime = new RuntimeClient({ readinessMode: "game" });',
    "await runtime.connect();",
    "const bridge = new AgentGameBridge(gameId, undefined, adapter);",
    "bridge.start();",
    "runtime.markReady();",
  ]);
  assert.match(skill, /`bridge\.stop\(\)` and `runtime\.disconnect\(\)` during teardown/);
  assert.match(skill, /Room and Archive `baseUrl` at the default `\.\/`/);
  assert.match(selfCheck, /managed Shell origin example[^\n]*#use-the-managed-shell-origin/);
  assert.match(selfCheck, /Verify these browser paths in the authorized Sandbox or Preview deployment/);
  assert.match(selfCheck, /test in signed-in authorized Preview/);
  assert.match(read("cli/README.md"), /quality\/README\.md#verify-hosted-browser-origins/);
  assert.match(quality, /SOURCE_SHELL_ORIGIN_OVERRIDE` fails/);
  assert.match(quality, /SOURCE_PLAY_BASE_URL_MISMATCH` fails/);
  assert.match(quality, /SOURCE_SHELL_ORIGIN_UNVERIFIED` and `SOURCE_PLAY_BASE_URL_UNVERIFIED`/);
  assert.match(quality, /The CLI reports source findings separately from target-host evidence/);
});

test("the browser integration guide covers capability gating and failed requests", () => {
  const guide = readFileSync(new URL("protocol/sdk-integration-self-check-prompt.md", repository), "utf8");
  const browser = guide.split("### 2. Verify the browser Game SDK")[1].split("### 3.")[0].replace(/\s+/g, " ");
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

test("the human gameplay chooser follows the prompt and the SDK capability table", () => {
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  const heading = "### Choose a gameplay mode";
  const [capabilities, requirements] = readme.split("\n## What your game needs\n");
  const [prompt, summary] = capabilities.split("\n## What the SDKs let you build\n");
  assert.ok(requirements);
  assert.ok(prompt.trimEnd().endsWith("```"));
  assert.doesNotMatch(prompt, /### Choose a gameplay mode/);
  const [table, chooser] = summary.split(heading);
  assert.match(table, /\| \*\*Room services and purchases\*\* \|[^\n]+\|\n\n$/);
  assert.deepEqual([...chooser.matchAll(/^\| `(state-based|real-time|hybrid)` \|/gm)].map(match => match[1]),
    ["state-based", "real-time", "hybrid"]);
  assert.match(chooser, /\[gameplay mode guide\]\(\.\/protocol\/gameplay\.md#declare-the-mode-once\)/);
});

test("the README leaves rotating workflow and toolchain versions in their source of truth", () => {
  const readme = readFileSync(new URL("README.md", repository), "utf8");
  assert.doesNotMatch(readme, /\b(?:workflow(?:\s+version)?\s+v?\d+|v\d+\s+(?:workflow|default)|Node(?:\.js)?\s+v?\d+|(?:Browser SDK|CLI)\s+v?\d+\.\d+\.\d+)\b/i);
  assert.match(readReadmePrompt(), /\bGuard v2\b/);
  assert.match(readReadmePrompt(), /\bobservationProtocol: 2\b/);
  assert.equal(readme.match(/^npx --yes @randseed\/cli@latest preflight$/gm)?.length, 1);
});
