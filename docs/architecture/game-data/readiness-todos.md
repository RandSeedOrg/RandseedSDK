# SDK integration readiness

Local task requested 2026-12-13. Target `main`, fetched base
`e9548a483ff2d4b11504a082d27f39741b75af00`. Planner worktree
`task/data-readiness-1213` started there with no imports. Local changes and
verification only. Publication requires separate authorization.

## Existing contract and bounded design

[Game Data v1](../../../protocol/game-data-v1.md), [Room Host v1](../../../protocol/room-host-v1.md#cross-release-data-continuity),
AGENTS.md and [transport GDT-SDK-01/02](data-transport/v1/todos.md) govern this
change. Those completed items cover transport errors, not acceptance.
Gamecreator source ee9d554a, GameRoom handle_game_data_vhost and GameArchive,
reject a disabled host gate with 503 GAME_DATA_DISABLED. Memory fallback
is an application risk. No host configuration, credentials, SDK wire fields,
callback semantics, persistence behavior or new dependencies are in scope.

- [x] Single domain is game integration readiness. The existing documentation
  and local CLI describe acceptance. SDK clients report existing host errors.
  Follow the user's requested levels and mandatory game data prerequisite.
- N/A for state transitions, concurrency, storage adapters, idempotency changes
  and numeric calculations. This clarifies guidance and diagnostics only.
- [x] No protocol change. Applicable required FAIL or UNVERIFIED blocks
  acceptance. Recommended gaps describe specific data/function loss, optional
  enhancements describe added value with no baseline harm. Applicability is
  separate from importance and evidence. N/A needs a reason.
- [x] File budgets below. Under 300 changed lines per slice, new/changed
  functions <=60 lines and <=3 control levels. Leave legacy long tests intact.
- [x] Local test doubles cover disabled diagnostics. CLI tests preserve HTTP
  behavior. Only authorized target evidence can prove deployed retention.
  Do not infer host enablement from process.env, builds, flags in game code,
  manifests or passing local commands.

## Builder conventions

Read the assigned files in your supplied fresh RandseedSDK worktree. All start
on the base above, with only the Planner-specified lock commit imported after
slice 1. The tracker is in the Planner worktree only. Read the workflow and
Builder role from the original Gamecreator checkout. This bounded local task
uses the user's explicit classification and existing contract. English only.
Keep other agents' changes, do not edit this tracker, and commit only assigned
files on the assigned branch. Use a TODO trailer with your assigned ID.
Use scoped escalation for git add/commit if read-only .git prevents them, and
for local loopback HTTP tests if blocked. Do not push or deploy.
For Node checks the Planner prepares isolated dependencies with npm ci.
Report commit, check exit, actual file counts and relevant limitations.

## DR-01 — lock acceptance criteria and storage audit

Locally verified, no dependencies. Builder matrix. Contract documentation:
`protocol/sdk-integration-self-check-prompt.md` (234 to ~280) and
`protocol/game-data-integration.md` (62 to ~100). Add a compact reusable
interface matrix under heading "Interface priorities" in the self-check
guide. Use exact lowercase required/recommended/optional, explain each
consequence/benefit, applicable core interfaces (including browser and Room),
storage, noncritical feature and enhancement examples. Keep the existing
PASS/FAIL/UNVERIFIED/N/A vocabulary, separate priority from status, require
concrete impact, evidence, remediation, and block acceptance on required
failures and missing proof. Include a worked storage verdict. Update its
copyable prompt, audit steps and report. Link the two guides.

In the game data guide add "Required persistence check" for games using
platform.data or requiring cross-release progression/inventory/rankings etc.
Identify missing integration even without a data call. Require host owner to
confirm GAME_DATA_STORE_ENABLED=true and test synthetic schema/write receipt,
read, restart and new room under a new runtime in same game and full environment,
compare stable keys, value and revision, check isolation and disabled/error path.
Use authorized disposable environments only. Fail for missing durable path,
silent fallback to memory or room state, loss, known off or 503 GAME_DATA_DISABLED
(nonretryable). Explain restart/update consequences, distinguish absent
evidence, and avoid claims of automatic SDK fallback or universal startup
failure. Preserve scope, no backfill, unknown outcome, room-local limits.
Verify with git diff --check, existing fixture check and named section/code checks.
Planner reviews each scenario against actual guides after integration.

## DR-02 — discoverability

Locally verified after DR-01. Builder entry. Documentation entry points:
`README.md` (246 to ~260) and `protocol/game-integration/SKILL.md` (76 to ~88).
In the README concrete interface table give each family its applicable
priority and concise effect of omission or benefit, including a new game
data row. Keep the contract conditional on actual needs, e.g. optional
Agent support can add assistance, reporting-only Result Units can be
recommended, active Room lifecycle and required saves are required.
Respect language and feature scope, do not require optional callbacks
such as Node onCommand in every game. Update the copyable prompt,
capability/interface and data guidance and skill
selection/report so every integration detects durable needs even when existing
code lacks a data call. Surface the mandatory host switch, restart risk,
the three levels with impact, separate status and release block. Use concise
links to both DR-01 sections. Preserve static/ephemeral N/A, Node/Rust only
for this SDK API, deployment boundaries and local vs host evidence.
Verify git diff --check, fixture check and named entry-point checks.

## DR-03 — Room preflight

Locally verified after DR-01. Builder preflight. Application:
`node/bin/room-check.mjs` (124 to ~133) and
`node/test/room-check.test.mjs` (107 to ~125). Give explicit local preflight
output for durable games, platform.data required, host GAME_DATA_STORE_ENABLED=true
UNVERIFIED, no release acceptance until cross-release readback. Explain memory
loss risk succinctly. Preserve existing targeting, exit codes, sanitized
failures and PASS LOCAL / Target host UNVERIFIED wording. No extra requests,
new commands, game-local gate reads or unconditional errors. Test via the
existing loopback CLI harness including a locally set flag that cannot pass
the host check. Keep legacy long test free of material changes, use small
helpers or separate focused test. Verify npm run build and Room CLI tests.

## DR-04 — Node diagnostics

Locally verified after DR-01. Builder node. Application: `node/src/game-data.ts`
(137 to ~145), `node/test/game-data.test.mjs` (166 to ~194). On
GAME_DATA_DISABLED only, give concise safe developer guidance naming required
host GAME_DATA_STORE_ENABLED=true, unavailable durable operations and loss on
memory fallback after restart/release. Preserve status, code, retryability,
other messages and transport semantics. Test via real SDK client and mocked
HTTP 503 including private details, no retry/fallback, with unrelated error
negative control. Verify npm run build and game data tests.

## DR-05 — Rust diagnostics

Locally verified after DR-01. Builder rust. Application:
`rust/randseed-game-sdk/src/errors.rs` (255 to ~266) and
`rust/randseed-game-sdk/tests/game_data.rs` (174 to ~222).
Same disabled guidance as DR-04 via existing creator_message and Display
where practical without API changes. Preserve ordinary errors, stable codes,
sanitization, status and retryability. Exercise a simulated host 503 via the
real data client in a new focused test, check unrelated code negative control.
Verify cargo fmt --all -- --check and cargo test --locked -p randseed-game-sdk
--test game_data.

## DR-06 — preflight and protocol reference

Locally verified after DR-01. Builder references. Documentation:
`protocol/room-preflight.md` (66 to ~76) and `protocol/game-data-v1.md`
(223 to ~234). Link DR-01 criteria from local workflow and game-data protocol.
Clarify required switch, 503 GAME_DATA_DISABLED, safe stop, memory loss after
restart/upgrade, applicable blockers and authorized readback. Follow existing
API and host boundaries. Verify git diff --check, fixture and link checks.

Planner final review covers full diff, changed callers, CLI tests and simulated
disabled transport in both SDKs, npm test, npm pack --dry-run, fixture checks,
Rust fmt and game_data, plus relative links and acceptance walkthrough.

## Dispatch checkpoint

DR-01 matrix integrated as 1b3ea71 from 2afbd37, no earlier imports.
Diff, fixture, both section anchors, disabled error and local links passed.
The priorities, storage workflow and worked failure agree with the contract.
DR-02 through DR-06 followed this check. Each Builder worktree started at e9548a4
and imported only 2afbd37 by fast-forward before dispatch. Node worktrees
have isolated npm ci dependencies. Keep Rust output in the local target dir.

## Local verification checkpoint

Six dispatches. Integration branch `task/data-readiness-1213`, reviewed at
`1588ccb35b126f077b0f2e7ed9182d39c63c5bb7` before this tracking-only update.
Each file was compared with its Builder commit. No other changes were imported.

| Slice | Builder commit | Integrated | Final lines in assigned order | Focused checks, all exit 0 |
| --- | --- | --- | --- | --- |
| DR-01 | 2afbd37 | 1b3ea71 | 276, 105 | Fixtures, anchors and disabled code |
| DR-02 | cb586e1 | 1588ccb | 263, 89 | Fixtures, gate, local links |
| DR-03 | 8f4182b | f911c72 | 129, 132 | Build and 16 Room CLI tests |
| DR-04 | 1a469d9 | 483b0c8 | 141, 200 | Build and 10 game data tests |
| DR-05 | 74323c7 | d1fd8f8 | 267, 231 | Rust format and 2 game data tests |
| DR-06 | 2ba276b | e686589 | 75, 232 | Fixtures, gate, local links |

- Node v24.14.1 and npm 11.11.0. `npm test` on f911c72 passed 135/135,
  including CLI loopback with a misleading local flag and a disabled write.
  `npm pack --dry-run --json` on 1588ccb rebuilt successfully and included
  the CLI, game data JS and all updated guides in the 62-file package.
- Cargo 1.100.1 with worktree-local target. `cargo fmt --all -- --check`,
  `cargo test --locked --offline -p randseed-game-sdk --test game_data` and
  `cargo test --workspace --locked --offline` passed at d1fd8f8, including
  all 77 Rust tests and a disabled read over local HTTP. Both SDKs preserve
  nonretryable disabled failures, retryable ordinary 503 responses and
  redaction. Later guidance changes did not change either suite's inputs.
- `node scripts/check-fixtures.mjs`, `git diff --check` against the base,
  and checks of 74 relative links and both new anchors passed. No max-lines
  lint configured. The CLI main is 44 lines, its new test is 24, Node error
  constructor 8 and tests 21 and 11. Rust helper and changed methods are
  under 12 lines each, new test 54. No new nesting beyond three levels.
  Existing long CLI and Rust test bodies were left alone.
- Initial integrated review passed. Required missing storage, disabled host,
  silent room fallback and loss block acceptance. Absent target proof blocks
  acceptance separately from local CLI success. No storage need or API use
  allows a reasoned N/A. Reporting and Agent examples explain secondary loss
  and added value. HTTP and callback contracts are unchanged.
- No application deployment or actual target restart or release was tested.
  Target retention remains UNVERIFIED. No external delivery was authorized.
  Next workflow step is an authorized task branch push and PR to main.

## Follow-up milestone — reuse the admin review scanner

The user requested one implementation assessment for authors, AI and review.
No new mandatory declaration, deployment gate, approval change or report schema.
New SDK worktrees start at fetched e9548a4 and fast-forward only to approved
local SDK snapshot 04e1941. Gamecreator worktrees start at fetched origin/dev
97da17f7bec584dd045af1cbaac0c79a7fb03a74, no imports. Planner checkouts are
/tmp/rs-shared-review-1213 and /tmp/gc-shared-review-1213 for this session.
See Gamecreator docs/architecture/creator/public-game-admin-review-plan.md,
docs/architecture/agent/agent-backend.md and docs/templates/randseed-deploy.yml
step sdk_adoption_report. The immutable Private Preview report has 13 ordered
v1 marks. The Worker checks identity and overrides browser.agent_sdk based
on the uploaded artifact. Admin handles older 12-item snapshots. There is
no platform.data item. Browser saves and Room carryover are distinct.

- [x] Single domain: implementation evidence. Authoritative source remains
  the reviewed v18 workflow. The SDK packages a generated, pinned core.
  Never load code from a game checkout, workflow, app dependencies or remote
  URLs during a local scan. Only maintainer regeneration reads the trusted
  Gamecreator template. Keep admin approval and host evidence separate.
- N/A for stateful commands, monetary math or storage changes. The local
  check reads files and emits JSON only. No secrets, source bodies or local
  absolute paths in evidence. Use Node built-ins, no dependencies.
- [x] Budgets below. Limit new functions to 60 lines and three control
  levels. Do not rewrite pre-existing workflow code in generated output.
- [x] Lock exact scanner with parity checks. Exercise static, full-stack,
  incomplete, artifact and data signals. No live host or release claims.

All follow-up Builders use the provided separate clean worktrees, preserve
others' changes and edit only allowed paths. Follow original Gamecreator
Builder/workflow instructions. No tracker edits. Include a TODO trailer.
Use scoped escalation when git metadata or subprocess restrictions demand
it. No pushing, PR, release or deployment. Report snapshot, lines, evidence.

### SR-01 — serial contract lock (Builder core)

No dependency. In SDK add scripts/sync-sdk-adoption.mjs (0 to ~80) and
protocol/sdk-adoption.generated.cjs (0 to ~135). Generate by extracting the
exact deindented Node scanner from the reviewed Gamecreator template above.
One occurrence of sdk_adoption_report under v18. From const fs declaration
through end of makeReport before the final try block, retaining all rules,
file filters, four marks, order and evidence selection verbatim. Export
collectSources, collectAgentArtifactFiles, makeReport, workflowVersion (18),
sourceSha256 (hex SHA-256 of normalized extracted scanner text including one
final LF), and a getter for scanIncomplete. Generated output must be marked
generated with provenance. Use separate module loaded only by the SDK CLI.
Maintainer script: node scripts/sync-sdk-adoption.mjs --check <template-file>
or --write <template-file> on a trusted checkout. Never evaluate the YAML.
Reject missing/ambiguous boundaries/version; --check must fail on drift
without writing. Do not embed local paths. Preserve exact source, keep
generated file plus generator below 300 total lines.
Builder verification below generates, checks, exercises a static + full-stack
fixture and tests drift via a modified template in /tmp. Planner repeats
and compares reviewed source text, then verifies local CLI against real
workflow using the same game artifacts in SR-04.

### SR-02 — SDK local evidence (Builder cli)

After SR-01. Two SDK files: protocol/sdk-adoption.mjs (0 to ~110)
and node/test/sdk-adoption.test.mjs (0 to ~130). Execute as
`node /path/to/reviewed-sdk/protocol/sdk-adoption.mjs --build-dir dist`
from game root, Node 20+. Use imported ./sdk-adoption.generated.cjs
exactly once per process with cwd, collectSources(process.cwd()),
collectAgentArtifactFiles(), makeReport(fullstack, sources, artifacts).items.
Trusted core exports workflowVersion, sourceSha256 and scanIncomplete
(boolean getter). Do not implement another 13-item scanner or read the
game's workflow. No network, writes, source execution, arbitrary script
loading or untrusted process.env report paths. Explicit --build-dir is
optional, set BUILD_DIR only from it, not inherited env. If absent or
missing, agent scan stays not_verifiable. Reject paths outside game root
including symlinks and invalid/unknown options. Static if no
randseed.fullstack.json, full-stack for a valid backend object (avoid
symlink configuration reads, fail invalid manifest safely). Fixed terse
stderr + nonzero on invalid inputs or a failed scan, no source content.

One JSON stdout object: workflowVersion, sourceSha256, fullstack, items
(the unchanged v1 13 items), gameData {mark, evidence, applicability,
host}. No deployment identity, upload or approval. Extra local hint ONLY:
look for direct Node platform.data access and Rust platform.data() access
among the same JS/TS/Rust sources, bounded to 3 paths. Distinguish partial
or absent server inputs (not_verifiable), not_detected and detected.
Use not_applicable for a confirmed static game for this server interface
only. Never equate missing evidence with inapplicability. Do not conflate
browser progress, persistentTable or room storage with platform.data.
Keep gameData.applicability and .host at UNVERIFIED, for separate human
or AI assessment. Do not infer approval, need, host health or persistence.
Builder tests spawn CLI with synthetic static and Node/Rust full-stack
fixtures, incomplete or missing evidence, excludes tests/examples, local
flags and identities ignored, invalid input/symlink, no game code
execution, artifact marker presence/absence. Use Node built-ins. Total
under 300 lines. Verify git diff --check, generated parity check and
node --test node/test/sdk-adoption.test.mjs with subprocess permission.
Planner repeats via npm test and compares SDK and workflow in SR-04.

### SR-03 — author and AI guidance (Builder guide)

After SR-01, SDK protocol/game-integration/SKILL.md (89 to ~102) and
protocol/sdk-integration-self-check-prompt.md (276 to ~310). Expose SR-02
invocation and source-checkout/installed paths, including cross-language use
and safe fallback when an older SDK lacks the tool. Both entry points must
route to the same rules; keep details in the self-check guide. Preserve
priority vs status, outcomes and all prior acceptance responsibilities.
Explain exact v18 source versus installed workflow / local digest,
13 static marks (detected, not_detected, not_verifiable, not_applicable),
the worker's authoritative uploaded Agent artifact check, non-blocking
review evidence versus independent applicability and target behavior. Include
gameData local-only hint, false positives/negatives (e.g. wrappers/comments
or language coverage), distinction from browser saves, retention even without
matching imports, and explicit conditions for required/unknown/N/A. Keep
this distinct from admin decisions and release gates. Document for SDK
maintainers how to --check/--write from a trusted reviewed Gamecreator
template and rerun cross-check before release; never use a game's workflow.
Verify git diff --check, node scripts/check-fixtures.mjs, local link and
CLI name checks. No new tests needed for prose; Planner checks examples
against integrated CLI and dry-packed file list.

### SR-04 — Creator AI and fidelity (Builder creator)

After SR-01 in Gamecreator. docs/guides/sdk-integration-self-check-prompt.md
(172 to ~198) and scripts/test-game-workflow.mjs (880 to ~950).
Add the same SR-02 command to the copyable Creator prompt and report steps.
App reads that file directly. Preserve pinned existing compatibility guidance.
Use a separate reviewed SDK checkout that contains the optional tool, gracefully
leave equivalent scan unverified when missing; never fetch or execute a
game-provided scanner. Describe v18 exact review evidence and four marks,
local/installed version skew, agent override, extra gameData evidence,
need vs host verification vs approval, three priorities and restart risk.
No gate or report schema changes. Add a regression smoke check on the
workflow's sdk_adoption_report scanner SHA-256 with actionable guidance
for syncing the public SDK on change. Run it without requiring a sibling
repo in CI. Use the reviewed SR-01 signature, see Planner tracker below.
Add an opt-in local cross-repo test using RANDSEED_SDK_ROOT (explicit
trusted checkout) to compare v18 items with actual local CLI across synthetic
static/full-stack and browser artifact samples. Reuse existing workflow test
harness where practical, preserve old test semantics, avoid enlarging legacy
long callbacks. Use yaml parser already available. No embedded second set of
rules. Verify git diff --check, node --test scripts/test-game-workflow.mjs
and run the cross-repo test once CLI exists if available to Builder. Planner
must run the opt-in test against integrated CLI and sdk:release:test.

SR-01 lock: workflowVersion 18, scanner SHA-256
d668f0052f17ea40b9dcc5e1b5ac5ecf5faaecb57e0155103d0faaa5fc024724.
Normalize extracted scanner by deindenting the ten template spaces and
using one final LF. For parsed YAML run text, take from the first const fs
through the end of makeReport before the top-level try that reads the
manifest. SDK Builder worktrees import a8b44a2 after 04e1941. The SDK
CLI, guides and Creator parity check use this locked interface. SR-04
Builder may leave optional opt-in run to Planner as the CLI is parallel.

### Shared scanner checkpoint

The task branch task/shared-review-1213 includes the prior 04e1941 snapshot
and the following assigned Builder commits. All imported SDK snapshots
are descendants of the fetched main base above.

| ID | Builder input | Builder commit | Integrated commit | Local result |
| --- | --- | --- | --- | --- |
| SR-01 | 04e1941 | a8b44a2 | 21783b2 | Exact v18 body, signature and drift check passed |
| SR-02 | a8b44a2 | a7e86f2 | 9199066 | Five fixture cases passed |
| SR-03 | a8b44a2 | 6b747b5 | 459c8a0 | Commands and onboarding reviewed |
| SR-04 | Gamecreator 97da17f7 | 42d0fa26 | Gamecreator 17c8d136 | Creator prompt and 30 workflow cases passed |

Reviewed SDK implementation HEAD 459c8a0d466ba6b35a644f11828db82c52c700b1.
Planner ran npm test (140 passed), shared room-host fixtures, 26 local links,
git diff --check, scanner extraction and negative drift cases. npm pack
--dry-run and a disposable unpacked install both contained the scanner.
The packaged command detected direct usage in the full-stack sample while
leaving host and applicability UNVERIFIED. In a reviewed Gamecreator tree,
set RANDSEED_SDK_ROOT to this SDK checkout and run npm run sdk:release:test.
All 36 tests passed, including comparing the actual template and local scanner
on the same sample inputs. Re-run this and the generator --check before
releasing a changed scanner. Repeat --write only from the reviewed template.

The local output supplements the v1 review evidence. It cannot establish
host settings or survival of saved data. The follow-up Creator work for
Sandbox feedback is tracked under docs/architecture/creator/sandbox-sdk-feedback-todos.md
in Gamecreator. A mandatory capability declaration remains out of scope.
This is a local checkpoint. No package publication, branch push, PR or live
target action was authorized. Release adoption and live durability remain
UNVERIFIED.

## README follow-up — RD-01

The user asked about the missing README entry for the shared SDK check and
Sandbox feedback. The previous 1588ccb covered priorities and storage only.
Fill this documentation delivery gap within the existing approved contract.
Fresh Planner and Builder snapshots start at fetched origin/main
e9548a483ff2d4b11504a082d27f39741b75af00 and fast-forward only to
4c437ce92539b603313dba7201317887957c8118. Integrate back to the local
task/shared-review-1213 delivery branch. No external action.

Only Builder readme_entry may edit README.md (263 to ~295 lines),
node/README.md (565 to ~575) and rust/randseed-game-sdk/README.md
(481 to ~490). Keep existing examples and links. The project has one root
README and the Node/Rust guides describe game-owned data. C++, Go and .NET
have no corresponding platform.data API. No behavior, release gate, state,
math, idempotency, schema or dependency changes. No tracker edits by Builder.

- In the English root README, add the shared scan to the copyable AI prompt
  and show the first-use command near onboarding. Run from game root with
  Node 20+, a separate trusted reviewed SDK checkout containing the script,
  and optionally an installed reviewed Git SDK. Use actual browser build
  directory, omit --build-dir if absent. No release, public main or existing
  package availability claims. Explain fallback on older revisions.
- Link protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan and
  protocol/game-data-integration.md#required-persistence-check. Explain
  the 13 shared v18 implementation marks, differing installed revisions,
  browser Agent artifact override, and separate Node/Rust gameData hint.
  Missing marks do not decide applicability. No acceptance or durability
  claim from code or enabled setting. Keep guidance short.
- Describe Creator Publish > Version History on compatible versions, when
  Sandbox upload is ready. Distinguish this build's scan from the bound
  host setting on eligible full-stack rows. Explain disabled, unverified,
  enabled, reload and cross-restart/release readback. Keep Sandbox usable.
  Do not imply approval, new formal gates or that this is deployed. Refer to
  /tmp/gc-shared-review-1213/docs/architecture/creator/sandbox-sdk-feedback-todos.md
  for reviewed behavior. Never include workstation paths in public guides.
- Add a concise pointer in each Node/Rust Game Data section to both guides,
  requiring GAME_DATA_STORE_ENABLED=true when used. Explain room memory risk
  and verification. No duplicate detailed instructions in language guides.
- Builder checks diff, relative Markdown links, both named anchors and fixture
  consistency. Focused docs checks are sufficient as code is unchanged.
  Follow AGENTS.md, .github/copilot-instructions.md and the original
  Gamecreator Builder workflow. Commit the three paths only with an RD-01
  TODO trailer. Planner repeats all checks, reviews instructions against
  actual UI and CLI, and runs the documented commands in a disposable fixture.

RD-01 local checkpoint. Builder ee49980 integrated as c180370 after
e17c3a3. Planner reviewed all three guides, confirmed 81 local links and
both anchors in each guide, fixture consistency, diff cleanliness and the
documented game-root scan with and without a supplied build directory.
The earlier 4c437ce did not include this follow-up. No publication.

## Language availability — LA-01

The user wants Go, .NET/C# and C++ marked "To be supported", retaining the
directories and reference sources. Only Node.js/TypeScript and Rust remain
supported server SDKs. This concerns onboarding, AI and Creator metadata.
Keep all technical parser aliases, fixtures, old game compatibility and CI.
No runtime, API or support timeline changes. Keep RD-01 content intact.
Fresh Planner and Builder trees from origin/main e9548a4 imported only
69e0e0bfad471b98165e2893777257ead53fa9cf. No publishing.

Builder languages owns only the root README.md (309 lines), go/README.md
(215), dotnet/README.md (95), cpp/README.md (155), protocol/room-host-v1.md
(824), protocol/game-integration/SKILL.md (100),
protocol/sdk-integration-self-check-prompt.md (329),
protocol/ai-multiplayer-migration.md (183) and
metadata/gamecreator-server-sdk-guide.json (259). Allow about ten extra
lines per file. Follow AGENTS.md and SDK Copilot instructions. Do not edit
the tracker or any code. Existing cross-language API and fixture descriptions
may stay as reference where identified as such. No changes to SDK scanning,
Game Data behavior, manifests, or old code. No state transitions, numeric
operations or runtime tests for docs-only support guidance.

- Use the exact phrase To be supported for the three in the root README,
  language READMEs near the top and AI entry points. Keep their code and
  reference docs. Direct new projects to Node.js/TypeScript or Rust. No
  promises or dates. Retire all five-language public support claims, broad
  capability matrices and direct recommendations to install planned SDKs.
  Preserve accurate distinctions for existing artifacts and room protocol.
- Use the existing metadata node object plus only Rust in languages. Add
  toBeSupported as an array of name/path pairs for Go (go), .NET/C# (dotnet),
  C++ (cpp). Update badge, summary (explicit To be supported) and descriptions.
  roomHostV1.privatePlayerViews.supportedBy contains only Node.js/TypeScript and
  Rust. Preserve existing technical references where useful for legacy
  compatibility, without implying endorsement. Gamecreator will separately
  render this source file using its established generator.
- Verify diff, local Markdown links, fixtures, metadata shape and Gamecreator
  validation. Planner repeats, reviews every changed hunk against carrier
  docs, checks generated Creator module parity, and checks no runtime changes.
  Commit only listed paths with an LA-01 trailer. No push or deployment.

## Short repository landing page — LA-03 and LA-04

The user explicitly asked for a simple, readable homepage explaining all
three priorities prominently. Move technical instructions to an AI-readable
guide and keep them linked. LA-01 language policy remains in force, as
does RD-01 onboarding. The SDK's 300 changed-line limit requires staging the
reference before shortening the homepage. Both new Builder worktrees start
at fetched origin/main e9548a4, importing only the prior task-owned
integration snapshot. No API, command, calculation, state, implementation
or release change. No runtime tests for documentation-only changes.
Use the existing role workflow, AGENTS and SDK instructions, no tracker
edits. Commit only assigned paths and include the TODO trailer.

### LA-03 — move technical reference

After LA-01. Builder reference owns README.md (~310 to ~240 lines) and new
protocol/server-sdk-reference.md (~220 lines). Copy the detailed material
from the current README starting at Run local Room preflight through the
end into this new technical reference. Retain runtime and protocol detail,
interface matrix, game data, examples and caveats, adjusting relative links.
Give the new file a title and brief link back to SDK adoption scan instructions.
The adoption scan CLI is already documented in
protocol/sdk-integration-self-check-prompt.md#sdk-adoption-scan. Replace the
last ~65-70 README lines (e.g. the long tick/command details and data
continuity section) by short links to the corresponding new guide sections
and preserve their existing anchors. Do not remove other front-page sections
yet. Keep total changes <=300, adjusting where that cut starts if necessary.
LA-04 removes the remaining overlap after the technical navigation is locked.
Verify links and fixtures and changed-line budget. Planner compares all
technical material, code examples and anchors before assigning LA-04.

### LA-04 — simple user homepage

After LA-03. Builder home owns only README.md (~240 to ~45 lines) and,
only if needed for a missing guide link, protocol/game-integration/SKILL.md
(~105 to ~107). Replace the front page with simple English in the repo's
language. Target about 200-300 words and <=55 lines with no shell commands,
long table or audit checklist. Existing technical details are in the new
protocol/server-sdk-reference.md, protocol/sdk-integration-self-check-prompt.md
and the game integration skill. Retain prior navigation and old heading
anchors via compact HTML anchor links where needed. Use the existing short
guide links and one copyable, executable AI prompt with reviewed skill path
and a public skill URL usable for discovery, asking AI to assess actual game
requirements, follow that skill and verify against the resolved SDK,
including saves, impact and next steps with no automatic deployment.

Near the very top make the following easy to scan: supported server SDKs
Node.js/TypeScript and Rust; Go, .NET/C# and C++ are To be supported; three
priority labels Required, Recommended, Optional with concrete game examples
and consequences. Required covers startup/core operations and promised
saves, e.g. a Room that cannot start. Recommended covers missing secondary
features or data, e.g. missing post-match reports. Optional adds value
without harming normal play, e.g. Sandbox diagnostics. Explain in plain
terms that platform.data requires GAME_DATA_STORE_ENABLED=true on the host
and a memory fallback risks losing saves on restart or release. Keep a brief
Publish > Version History pointer for compatible Creator builds, distinguish
a setting from real retention and link the persistence check. Keep Node,
Rust, browser, technical reference, AI Skill, scan and full matrix discoverable.
Preserve the Room workflow, approved private-delivery checks and evidence
details via maintained guides, with no implication of actual deployment.
Verify links and fixtures and <=300 changed lines. Planner reviews home,
follows the linked AI path, checks old heading links, runs the documented
scanner from the dedicated guide and re-verifies language metadata.

### LA-04 navigation lock

The reference is a faithful relocation of the prior command and interface
details. The Skill may include a brief reference link and retain the short
Sandbox navigation details from the old homepage (compatible Creator and Play,
Publish > Version History when ready, build marks vs current host, disabled
contact owner, unverified reload, enabled still test). Keep this near the
scanner instructions so the AI can follow it. Keep the direct priority
examples and public Skill URL on the homepage itself. One compact HTML line
can preserve a group of old anchors beside the relevant navigation.
The historical heading with & uses supported-server-languages--fixed-runtimes.
Use /tmp/rs-home-navigate-1213.mjs for precise anchor checks. The landing
page should stay very short (~35-42 lines is fine). Include the clickable
links to the scan, skill, full interface matrix and persistence check,
alongside human-readable guidance. Use git diff --cached --numstat before
committing to keep LA-04 within 300 lines including deletions.

### LA-04 wording review

Use reader-facing examples. A room that fails to start leaves players
unable to begin a match. Without secondary reports players can finish
the game but may miss post-match statistics. Optional connection
diagnostics help locate multiplayer problems faster without affecting
normal play when absent. Keep technical names such as Result Units and
Room lifecycle in the linked matrix. Use a short AI instruction; choose
a local reviewed skill copy when available and a public discovery URL
otherwise. Retain the existing AI evidence and authorization boundaries.

### Language and homepage checkpoint

All local Builder results were collected. Go, .NET/C# and C++ remain in
their original directories as references. Only Node.js/TypeScript and Rust
are recommended for new server integrations. The metadata, guide and AI
changes are one public support policy. No runtime identifier was removed.

| ID | Imported snapshot | Builder | Integration |
| --- | --- | --- | --- |
| LA-01 | 69e0e0b on SDK e9548a4 | 28727f9 | 0d0f364 |
| LA-02 | d38800c9 on Creator 97da17f7 | 91b34da6 | Creator a533ea49 |
| LA-03 | 696af3d on SDK e9548a4 | 1a9016a | 213107b |
| LA-04 | 034be72 on SDK e9548a4 | 36dbbda | d873bb3 |

Planner checked the final SDK docs snapshot at
d873bb3209cd8933df2a75f8678d8976a4f4acd0. The 42-line homepage renders
12 links. All nine earlier heading anchors remain reachable. Verified 102
local links, the public language statuses, metadata and guide sync format,
and room-host fixture copies. The entire former technical section from
local Room preflight onward was preserved in protocol/server-sdk-reference.md
with corrected relative paths and one heading level adjustment. The detailed
scan remains under the self-check guide. The Skill includes Sandbox feedback,
host verification and the distinction between permissions and evidence.
The actual game-root CLI ran on disposable source with and without build
artifacts. Generator --check matched the trusted v18 template. A local
package dry-run included the homepage, reference, self-check, Skill and CLI.
The corresponding Gamecreator task branch is at 1797bd79 with the locally
generated guide and tests. See its sandbox-sdk-feedback-todos.md checkpoint.

Only local task branches were updated. Existing user worktrees, remote main,
public skill URL and live Creator pages remain unchanged. External
publication or deployment requires separate authorization.

## Standalone AI prompt — CP-01

The user asks for the homepage copyable prompt as the AI entry to the Skill,
self-check and API docs. The b03d108 homepage contains one fenced text block,
but only the Skill URL is inside it. The other navigation does not travel
when a person copies the prompt. Before simplification the main and 69e0e0b
prompts explained integration in more detail but still relied on relative
lookups. The game may have no SDK checkout. Existing authorization covers
this small documentation correction and regression test. No game logic,
state, API, release, dependency or version changes. No push or deployment.

Planner and Builder start at fresh origin/main
e9548a483ff2d4b11504a082d27f39741b75af00 and fast-forward only to the assigned
b03d10803a1ee86e473e4cdb496ccfb36cd62e16. Planner owns the tracker.
Builder prompt owns README.md (42 to ~55 lines) and new
node/test/readme-prompt.test.mjs (~50 lines). Follow SDK AGENTS.md and
.github/copilot-instructions.md. Do not edit other files or the tracker.
Commit locally with TODO CP-01. The delivery branch is task/shared-review-1213.

- Provide a highly visible, clearly titled copyable prompt near the top
  (after the two supported/planned language lines works well). Preserve
  the old integrate-a-randseed-game-with-ai anchor, language policy, priority
  examples, data-loss warning and all navigation. Keep the front page simple.
  Use one fenced text block with all instructions and complete URLs inside
  for native GitHub code-block copy. No fragile custom controls, scripts or
  separate snippets. Keep prose short, English, easily scanned. The user must
  be able to paste only that block from an unrelated game repository.
- Ask the AI to inspect this game's source, lockfiles and build, read the
  Skill, applicable API docs and self-check, implement the requested SDK
  integration (audit-only if requested), then execute applicable checks
  including save retention across restart/release. Prefer matching reviewed
  SDK docs if available, use these public docs for discovery, only rely on
  the game's resolved versions, browser README and installed declarations.
  No invented APIs. Include redacted evidence, priority, consequences, status
  and next actions. Unverified evidence stays unverified. Keep host checks
  in authorized Sandbox/Preview. No deployment. Keep user-facing criteria
  outside the block concise. Avoid duplicating the technical guides.
- Inside this single block include clear labels and each literal public URL:
  https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-integration/SKILL.md
  https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/sdk-integration-self-check-prompt.md
  https://registry.npmjs.org/@randseed%2fgame-sdk
  https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/room-host-v1.md
  https://raw.githubusercontent.com/RandSeedOrg/RandseedSDK/main/protocol/game-data-v1.md
  All five actual GETs were public, HTTP 200, under Planner review.
  For the browser API use the registry's readme field for discovery and
  installed @randseed/game-sdk README and TypeScript declarations for actual
  API usage. CreatorGuide.tsx lines 562-568 uses the same installed contract.
  Resolve further relative links against their document URLs. Do not rely
  on unreleased server-sdk-reference.md as a public API doc URL, invent an
  api-doc path, assume user has Gamecreator/SDK files, or fetch and run code.
  Keep the existing server reference as a local navigation link.
- Include a focused offline node:test regression, automatically selected by
  existing npm test. Extract the single copyable block irrespective of the
  rest of the README and ensure complete exact links are inside, the GitHub
  paths point to real docs and the prompt still asks for integration and
  verification. No brittle prose snapshot or runtime network dependency.
  Verify the focused Node test, diff, fixtures and Markdown links. Also
  inspect actual rendered output using the local MarkdownIt previously
  installed at /tmp/gc-languages-plan-1213/node_modules/markdown-it, with
  a temporary verification if needed. No new package. Return exact commit,
  measured lines, documentation and regression evidence. Planner repeats
  on the delivered snapshot, checks rendered copy vs source, public URL
  availability and negative regressions for missing in-block docs.

### CP-01 local acceptance

Builder prompt committed 124d0f1072f4ed7923295285108010cad62f63eb
on the assigned b03d108 snapshot. Planner imported that commit after tracker
88a764ae73b960bb74ef44aa30652d270319d249. Verified integrated HEAD
0f59673550a0f50d4f882fb5b4250001ebeec5ae. Delta review covers README.md
(57 lines), node/test/readme-prompt.test.mjs (33) and this tracker only.
No changes to runtime, API contracts, language status or deployment.

- Builder and Planner passed the focused test, diff check, shared fixtures,
  11 local links, homepage navigation including nine legacy anchors, and
  rendered Markdown checks. The single MarkdownIt plaintext block matches
  the source text exactly (1,560 UTF-8 bytes). An unmodified temporary copy
  passed. Moving each URL outside the block failed all five negative cases
  with the expected missing-link error.
- The four anonymous raw GitHub GETs returned HTTP 200, matching the four
  origin/main files byte for byte. The public npm registry GET returned
  HTTP 200 with browser API docs in its readme field. The prompt requires
  verification against installed versions. Public main can differ from
  the unpublished local Skill, self-check and server reference.
- Offline npm ci and TypeScript build passed. The first sandboxed npm test
  stalled with child test failures and was stopped. The authorized host run
  on the same checkout passed all 141 tests across five suites with no skips.

Accepted for local fast-forward to task/shared-review-1213. No live GitHub
button, AI session in a separate game, Sandbox or release was exercised.
Remote changes, external review and publication need separate authorization.

## PR #40 — independent scanner tests (R40-01)

The user requested fixes for [scanner parity](https://github.com/RandSeedOrg/RandseedSDK/pull/40#discussion_r4905286899)
and [generator behavior](https://github.com/RandSeedOrg/RandseedSDK/pull/40#discussion_r4905286915).
Both refer to the same coverage gap. The original test derives both the
scanner body and reported digest from the checked-in module. A different
body and matching digest could pass. It never runs the sync script.

**Scope.** Only offline Node tests. Preserve the single v18 source, CLI,
generator, package, workflows and docs. No runtime state or contract changes,
no network dependency, no full second copy of the reviewed scanner.
The existing npm test glob in the Node SDK CI job includes both files.
Fresh Planner and Builder worktrees start at fetched main e9548a4, then
fast-forward to the assigned PR #40 snapshot d17ac619f34035631e48f6b3953f6502d20f6aac.
Planner owns this tracker. Builder generator owns only the two test files.
Do not edit other work, push, post or resolve reviews in this slice. Delivery
to the existing PR follows integrated review. No merge, release or deploy.

- [x] **R40-01**. In node/test/sdk-adoption.test.mjs (131 to ~136 lines)
  retain the computed-body and report consistency check and also bind the
  report to the independently reviewed v18 SHA-256
  d668f0052f17ea40b9dcc5e1b5ac5ecf5faaecb57e0155103d0faaa5fc024724.
  Planner independently confirmed it from lines 618–742 of the v18
  sdk_adoption_report step in docs/templates/randseed-deploy.yml after
  removing ten leading spaces, including the final LF. Explain provenance
  in a short test comment. Review source changes before updating this pin.
- In new node/test/sync-sdk-adoption.test.mjs (~100 lines), exercise the
  actual sync script via Node subprocess in a temporary scripts/protocol
  tree, never writing the tracked module. Use a small hand-authored v18
  template fixture independent of generated output with distinct surrounding
  step and entrypoint sentinels. Check extraction against expected body and
  digest, excluding unrelated content. Check --write then matching --check,
  changed valid template yielding a nonzero --check with no changes to the
  original output, then --write and --check for the updated body. Reject
  wrong version and malformed extraction boundary without clobbering the
  last good output. Cover LF/CRLF normalization. Check diagnostics for
  intended failure causes. Never execute template code. Clean up temp files.
- Verify with git diff --check and node --test node/test/sdk-adoption.test.mjs
  node/test/sync-sdk-adoption.test.mjs. Keep the total change below 300
  lines and each function within 60 lines and three nesting levels.
  Planner verifies integration, full npm test, negative mutations and
  --check against the real reviewed template before updating PR #40.

### R40-01 acceptance

Builder generator committed b7b0c106392dd21876a5ac91005ce65dd794ded8.
Integrated HEAD 35f0883410d81939d6513abe57035ea43c7a0573 contains the
two test files unchanged (133 and 137 lines). Focused tests passed 8/8,
npm test passed 144/144 and shared fixtures matched. The sync script
passed --check against the actual reviewed v18 template. The opt-in
Creator comparison ran with the integrated SDK and all 36 checks passed.
No new dependencies, runtime changes or additional test jobs.

In disposable copies, synthetic scanner drift with a matching new digest
passed all five old tests and failed the new independent pin. Other
negative checks caught a disabled --check comparison, wrong extraction,
skipped workflow version check and skipped scanner boundary check.
The clean fixture passed. These tests protect scanner parity, without
validating any target deployment or save retention.
