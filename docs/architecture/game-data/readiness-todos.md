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

Ready, no dependencies. Builder matrix. Contract documentation:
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

Queued after DR-01. Builder entry. Documentation entry points:
`README.md` (246 to ~260) and `protocol/game-integration/SKILL.md` (76 to ~88).
Update the copyable prompt, capability/interface and data guidance and skill
selection/report so every integration detects durable needs even when existing
code lacks a data call. Surface the mandatory host switch, restart risk,
the three levels with impact, separate status and release block. Use concise
links to both DR-01 sections. Preserve static/ephemeral N/A, Node/Rust only
for this SDK API, deployment boundaries and local vs host evidence.
Verify git diff --check, fixture check and named entry-point checks.

## DR-03 — Room preflight

Queued after DR-01. Builder preflight. Application:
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

Queued after DR-01. Builder node. Application: `node/src/game-data.ts`
(137 to ~145), `node/test/game-data.test.mjs` (166 to ~194). On
GAME_DATA_DISABLED only, give concise safe developer guidance naming required
host GAME_DATA_STORE_ENABLED=true, unavailable durable operations and loss on
memory fallback after restart/release. Preserve status, code, retryability,
other messages and transport semantics. Test via real SDK client and mocked
HTTP 503 including private details, no retry/fallback, with unrelated error
negative control. Verify npm run build and game data tests.

## DR-05 — Rust diagnostics

Queued after DR-01. Builder rust. Application:
`rust/randseed-game-sdk/src/errors.rs` (255 to ~266) and
`rust/randseed-game-sdk/tests/game_data.rs` (174 to ~222).
Same disabled guidance as DR-04 via existing creator_message and Display
where practical without API changes. Preserve ordinary errors, stable codes,
sanitization, status and retryability. Exercise a simulated host 503 via the
real data client in a new focused test, check unrelated code negative control.
Verify cargo fmt --all -- --check and cargo test --locked -p randseed-game-sdk
--test game_data.

## DR-06 — preflight and protocol reference

Queued after DR-01. Builder references. Documentation:
`protocol/room-preflight.md` (66 to ~76) and `protocol/game-data-v1.md`
(223 to ~234). Link DR-01 criteria from local workflow and game-data protocol.
Clarify required switch, 503 GAME_DATA_DISABLED, safe stop, memory loss after
restart/upgrade, applicable blockers and authorized readback. Follow existing
API and host boundaries. Verify git diff --check, fixture and link checks.

Planner final review covers full diff, changed callers, CLI tests and simulated
disabled transport in both SDKs, npm test, npm pack --dry-run, fixture checks,
Rust fmt and game_data, plus relative links and acceptance walkthrough.
