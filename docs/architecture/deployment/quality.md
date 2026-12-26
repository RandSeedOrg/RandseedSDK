# Game quality preflight design and acceptance tracker

## Scope

Extend the deployment report produced by the reviewed Node CLI. A game
selects local scenarios in a committed version 1 plan. No other repository
must change to get source advice. Deployment v19 still owns its install,
browser validation and packaging behavior. Game authors own their data model,
test adapters and assertions. No persistence API, server SDK export, payment
contract, host behavior or production gate changes.

The command composes the filesystem readers, build adapter, optional local
Room probe and counted test runner. No additional dependencies. Shared
runtime types, other server languages and protocol wire fixtures are
unaffected. See the [game guide](../../../protocol/quality/README.md) for
the consumer contract.

## Evidence lifecycle

No persisted state machine, external mutations, concurrent writers or
migration. Every invocation creates a fresh report. A retry exports the
selected revision again. A result applies only to its inputs and scope.

| Evidence | Condition | Outcome and recovery |
| --- | --- | --- |
| Source hints | JS, TS or direct npm dependency risk | Advisory unless a required source check or the retired Server SDK distribution rule applies. |
| Unconfigured game | No quality plan | N/A for local game scenarios. Required configuration checks still run. |
| Invalid selection | Invalid schema or unsafe test path | FAIL before starting game programs. Fix the selection. |
| Required evidence | Missing test, skipped execution, timeout, no counted assertion or unsupported prerequisite | UNVERIFIED. Supply the evidence and rerun. |
| Required test | Failed assertion or scenario exception | FAIL. Reproduce against the game adapter and correct the defect. |
| Verified group | Completed local checks | PASS only for that group. Check the target platform separately. |

Read-only uses the current directory and never invokes game programs.
A build runs trusted code in a temporary export. Scenario file identity is
captured before the build and checked again before execution. A temporary
directory, short-lived child processes and reduced environments limit routine
cross-run interference. Arbitrary game code can still access the machine.
Use synthetic identities and fixtures, offline fakes and a disposable
environment free of production credentials. Never infer production
compatibility from a local pass.

Exit precedence remains 1 for a failed check, otherwise 2 for missing
required evidence, otherwise 0. Invalid usage exits 2. The JSON document
contains stable statuses and codes, never scenario output or raw stack
traces. Source analysis is heuristic and independent of the mandatory
artifact scan. Dependency declarations alone cannot establish that a package
is published, compatible, or included in the deployed executable.

## Architecture checks

- [x] One report and one-way calls from CLI orchestration to local adapters.
- [x] No durable job state. Idempotence of real player mutations is outside
  this local checker. Synthetic tests exercise duplicate and stale inputs.
- [x] Example value checks use integer units. No payment fulfillment occurs.
- [x] Each atomic change includes its tests within the 300-line limit. Source
  files target fewer than 500 lines with a hard limit of 1,000. Functions
  are limited to 60 lines and three control-flow levels.
- [x] CLI help, inventory, prompts and package checks cover the integration.
  No change to the browser SDK or public server language declarations.

## Implementation tracker

The baseline is `a42a9ad`. The following checks belong to the same draft
and concern local evidence only.

| Task | Boundary | Verification |
| --- | --- | --- |
| Q-01 | Versioned plan and stable group reporting | Missing, malformed, unsafe, oversized and changed files, committed HEAD versus inspection |
| Q-02 | Bounded source advice | Source locations, comments, UI and vendor exclusions, unchanged v19 rejection |
| Q-03 | Direct npm declarations and SDK pins | Matching, different, incomplete, private and unsupported inputs |
| Q-04 | Counted scenario execution | Assertion counts, failed and caught assertions, skip, empty, premature exit, privacy and timeout |
| Q-05 | CLI composition | Both scopes and formats, legacy behavior and mixed results |
| Q-06 | Opt-in local Room evidence | Real loopback synthetic game, negative contract, missing prerequisites and cleanup |
| Q-07 | Six game scenario examples | Successful assertions and injected faults, no real players or purchases |
| Q-08 | Consumer contract | Inventory and prompt tests, copyable example and upgrade limits |
| Q-09 | Final integration | Package contents, CLI smoke tests, Node suite, fixtures, budget and whitespace |

Run the focused checks with
`node --test node/test/quality-*.test.mjs node/test/deploy-*.test.mjs node/test/readme-prompt.test.mjs`
after `npm run build`. Use Linux with Node 22 or 24 for local build-mode
coverage. Use the matching Node major for an explicit runtime in a staged
Room probe. Workflow v19 still builds with Node 24.
Run `npm test`, `node scripts/check-fixtures.mjs` and
`npm pack --dry-run --ignore-scripts --json` for release-shape evidence.
Browser layout, end-to-end platform tests, an actual game's business logic
and target-host verification require separate evidence.

## Adoption and recovery checks

Compare older games, revisions that already moved work off the tick path,
and a new game built with its tests. These checks have separate scopes.

| Scope | Evidence | Follow-up |
| --- | --- | --- |
| Existing source | Bounded local resolution of typed Room callbacks, named imports and awaited operations | Inspect both reported locations. Test slow storage and failed writes. |
| Recovery risks | Room connection callbacks, mixed deltas or a scheduled settlement near result emission | Treat each as a review cue. Reproduce both event orders, missing samples or an interrupted final write with the game's implementation. |
| Missing plan | Backend with no selected scenarios | Recommend applicable local checks. Keep gameplay unverified and the existing deployment exit code. |
| Supplied demonstration | Successful counted assertions using the supplied example model | Record sample-only evidence as UNVERIFIED. Bind the scenario to the game. A failed assertion is still FAIL. |
| Project tests | Counted assertions on each selected scenario | Verify a deliberately faulty revision fails and a repaired revision passes. A custom test's coverage remains the author's responsibility. |

The examples distinguish utilities such as deferred responses and paged
data from the demonstration game. A real adapter can use test utilities.
No inference from callback names proves a defect, and a scanner that finds
no warning cannot establish correctness. The same artifact checks apply to
new projects and upgraded games, including bundled SDKs.

| Task | Regression evidence |
| --- | --- |
| RE-01/02 | Typed callbacks, bounded helper resolution, negative controls and source review locations |
| RE-03 | Guidance for an unconfigured backend, scenario-specific fixes and two fixed external source snapshots |
| RE-04 | Restart, final-frame, time, projection, history and scope changes with injected faults and sample-only controls |
| RE-05/06 | An independent game, broken and repaired revisions, and a single copyable implementation and audit prompt |

## Distribution and dependency evidence

The optional `@randseed/cli` package exposes a single `randseed` executable.
It ships the same preflight implementation and the compiled validators
used by its Room checks. It does not install the private Node Server SDK
or change the Rust SDK. A reviewed SDK commit is built and packed in an
isolated job. Publishing requires a separate permission and the same
verified archive. A successful local pack or a package name that returns
no results on npm cannot establish publication or publishing rights.

Read-only inspection reads bounded files without invoking npm or Cargo.
It checks that supported declarations point at the official SDK source
and that the corresponding lock identifies a specific commit. A moving
declaration only selects a source. Its lock records the revision to
review, commit and reproduce. This cannot establish that a commit is
current or that a deployed game is using it. The quality plan's SDK
requirement aggregates applicable evidence across languages. A missing
or ambiguous source cannot pass merely because a different SDK matches.
Without the requirement, these findings remain advisory.

| Task | Verification |
| --- | --- |
| PUB-S1 | Default Git source, main and exact revision declarations, resolved npm identities, mismatched roots and links |
| PUB-S2 | Cargo manifest and lock evidence, supported workspace inheritance, mismatched or ambiguous sources and read-only behavior |
| PUB-P1/2 | Build, pack, inspect and consume a self-contained archive in isolated projects, including an existing same-name executable |
| PUB-S3 | One copyable prompt, updated adoption and quality guides, explicit release and host prerequisites |

After building, run `node --test node/test/cli-*.test.mjs node/test/quality-*.test.mjs`.
Pack with `node scripts/pack-cli.mjs "$out"` where `out` is an empty
absolute directory outside this checkout. Check the source commit,
archive identity and digest before authorizing any later release.

### P0-3 · Game Data recovery and quality evidence

Approved follow-up to Q-04, Q-07 and Game Data readiness at
`origin/main` `cb2ecdce53969f34d9e4c816e240670e84513fb3`. This changes
local preflight evidence for data-dependent Room actions. A counted
assertion can succeed after forcing a retry or treating an absent receipt
as rejection. No host, storage, game or SDK transport changes.

**Boundaries.** CLI → bounded source snapshots → pure evidence rules →
existing checks, fixes and findings. Inspect selected cold-start, slow-io
and multi-room scenarios and local imports under `test/randseed`. Reject
symlinks, traversal and unbounded graphs. Keep source scan limits, assertion
outcomes, exit codes and read-only safety. Use
`{snapshot,index,code,reason,action,field?,advisory?}` candidates.
The shared context includes `scenarioSnapshots`, masked source snapshots
with per-file `scenarios` membership. Use UNVERIFIED for specifically
evidenced gaps, otherwise advisory. No mandatory wallet, opt-in or
self-declared pass. Include repairs and acceptance steps in text and JSON.

**Optional helper.** `verifyDataDependencyRecovery` uses counted
assertions, a game-bound driver, controlled time and local storage doubles.
These transitions are observations, with no CLI state or new wire fields.

| Current Status (From) | Event | Guard | Target Status (To) | Deterministic Side Effects / Idempotency |
| --- | --- | --- | --- | --- |
| Cold | Initialize | Action needs data | Pending | Start scoped read. |
| Pending | Deadline | Request ongoing | Pending | Block dependent effects. Bound reads and allow unrelated progress. |
| Pending | Late result | Old revision or scope | Pending | No authorization or replay. |
| Pending | Automatic progress | Current result or fresh retry | Ready | Restore required Guards. No replay. |
| Ready | New intent | Valid and matching receipt | Ready | One effect per action ID. |

**Self-check.** [x] CLI boundaries. [x] Retry and identity above.
[x] Integer elapsed time and revision checks. [x] No dependency, language
or wire change. [x] Budgets below, methods ≤60 lines and three levels.
Storage adapters are N/A because only disposable local scenarios execute.

**Execution tracker.** At most 300 changed lines per item. C passes
its local commits to B for integration. All new files start at zero.

| ID | Dependency and owner | Files and line estimates | Outcome |
| --- | --- | --- | --- |
| C1 | C | `node/bin/quality-scenario-files.mjs` →105, `node/test/quality-scenario-files.test.mjs` →110 | Bounded `readScenarioSnapshots(root, quality, sourceSnapshot)`. |
| C2 | C1, C | `node/bin/quality-scenario-source.mjs` →175, `node/test/quality-scenario-source.test.mjs` →120 | `scenarioEvidenceCoverage` and `scenarioEvidenceGuidance` entries. Check receipts, Guards, client and retry evidence. |
| C3 | C2, C | `node/bin/quality-scenario-source.mjs` 169→265, `node/test/quality-scenario-source.test.mjs` 110→180 | Resolve bounded guard re-exports and direct scenarios. Preserve unrelated error paths. |
| B1 | B | `protocol/quality/data-dependency-recovery.mjs` →145, `node/test/quality-data-dependency-recovery.test.mjs` →150 | Optional helper. Simulate 2300 ms beyond 900/1200 ms, faults and repairs. |
| B2 | B | `node/bin/quality-data-recovery.mjs` →185, `node/test/quality-data-recovery.test.mjs` →110 | `dataRecoveryCoverage` and `dataRecoveryGuidance`. Trace bounded reads. |
| B2a | B2, B | `node/bin/quality-data-recovery.mjs` 177→295, `node/test/quality-data-recovery.test.mjs` 94→175 | Index bounded callers. Cover alternative status and boolean gates, inline races and unrelated controls. |
| B3 | B2a, C3, B | `node/bin/quality-source.mjs` 538→575, `node/bin/report-guidance.mjs` 207→235 | Integrate coverage and guidance. |
| B4 | B3, B | `scripts/pack-cli.mjs` 85→95, `cli/package.json` 17→17 | Pack modules and check 0.2.3. |
| B5 | B3, B | `node/test/quality-recovery-preflight.test.mjs` →210 | CLI bad/good fixtures, text/JSON and exits. |
| B5a | B5, B | `node/test/quality-recovery-preflight.test.mjs` 193→265 | Bind the repaired fixture to its packaged entry point and client executor. Check the dispatched Guard and transport ID. |
| B6 | B1, B | `docs/sdk-interface-levels.md` 246→276, `protocol/quality/README.md` 516→580 | Classify helper, driver fields, defaults and failure. |
| B7 | B5a, B6, B | `README.md` 194→212, `docs/architecture/deployment/cli.md` 287→320 | Copyable prompt, limits and repair. |
| B8 | B7, B | `cli/README.md` 101→119 | Align the published CLI instructions and link the game-bound recovery examples. |
| P | Planner | `docs/architecture/deployment/quality.md` 275→390 | Tracker. |

**Verification.** Run `npm run build` then `node --test node/test/quality-scenario-*.test.mjs`
for C or `node --test node/test/quality-data-*.test.mjs` for B, and
`git diff --cached --check`. B runs `npm test` on the integrated snapshot.
Compare a pinned external game using `preflight --read-only --json` only.
Verify clean base and candidate packs and CLI version per Copilot instructions.
Review full diff, budgets and seven principles separately. Target-host
behavior remains unverified.

**Focused evidence.** C1–C3 passed eight source and import tests before
integration at `e3d866c`. B1–B2a exercised the 2300 ms delayed result,
checked the wire action ID independently of the game intent and reproduced
an abandoned read without importing the optional helper. B3–B5 verified
that a passing local scenario can still yield exit 2 for missing evidence.
A repaired fixture returned 0 and a faulty receipt handler returned 1.
The test driver now imports the fixture's packaged server and browser code.
These synthetic cases establish local behavior only.

### Manual npm release

RandseedSDK owns the workflow and its npm credentials. Only
[`npm publish`](../../../.github/workflows/npm-publish.yml) releases the
standalone CLI. Gamecreator's SDK release workflow does not release it.
The only package is `@randseed/cli` and the only target is the public npm
registry. The root Server SDK remains private. The SDK repository's
[`cli/package.json`](../../../cli/package.json) selects the package version.

| State | Condition | Result |
| --- | --- | --- |
| Start | Manual dispatch on the official repository's main branch | Bind this run to the event commit. Reject other sources. |
| Verify | Tests and package validation pass | Record the source, version and digest and upload one tarball. Without a publish request, stop here. |
| Publish | Explicit request and authorization through `NPM Release` | Verify the same archive again before publishing with the selected tag and scripts disabled. |
| Failure | Build failure, missing authorization or mismatched artifact | Stop. Check the run and npm version before retrying. Never replace an existing version. |

Separate dispatches can use different commits. Check the verified version,
commit and digest within the run requesting publication. The workflow
serializes release runs and does not cancel a running publication.
For setup and the approval procedure, see the [CLI guide](../../../cli/README.md).

| Task | Regression evidence |
| --- | --- |
| PUB-H1 | Reject mismatched sources, package identities and archives. Check a real CLI tarball. |
| PUB-H2 | Verify manual inputs, branch selection, artifact transfer and the permission boundary. |
| PUB-H3 | Document setup and confirm that the local package can be consumed without a release. |

### CLI version checks before review

The [manual release](#manual-npm-release) and PUB-P1/2, PUB-H1–H3 above
verify package identity and control publication. At `eb57cb70`, the packed
CLI had new Room checks while its declared version already existed on npm.
Extend those checks to PRs without changing the release workflow. Compare
the files in the base and proposed CLI packages, ignoring only source
commit provenance. For a changed package, compare its version with the
public registry's `latest` and full version list. A previously prepared
version can still be used while it is available. An occupied or outdated
version fails. Unavailable registry evidence is unverified and must be
retried. The check cannot reserve a version or authorize publication.

This review concerns standalone CLI packaging. No public SDK methods,
IDE declarations, wire fields, host behavior, persisted data, lifecycle
or value calculations change. The read-only comparison needs no release
credentials. Review the package again at release time.

| Work | Files and estimated lines | Verification |
| --- | --- | --- |
| PUB-V1 | `cli/package.json` 17→17, this tracker 227→275 | Build and pack the candidate, verify provenance and new Room checks, and compare against the official registry. |
| PUB-V2 | `scripts/check-cli-version.mjs` 0→175, `node/test/cli-version.test.mjs` 0→115 | Compare real package contents. Test unchanged files, changed files, occupied versions including other tags, older versions, available candidates and unavailable metadata. |
| PUB-V3 | `.github/workflows/validate.yml` 90→125, `node/test/cli-version.test.mjs` 115→145 | Check a pull request against its exact base. Skip registry lookup for equivalent packages. Keep ordinary main builds and manual releases independent. |
| PUB-V4 | `AGENTS.md` 49→65, `.github/copilot-instructions.md` 174→205 | Make both entry points require actual target-worktree instructions, a short baseline report, and package evidence before PR delivery. |

PUB-V1 establishes the candidate for PUB-V2. PUB-V3 and PUB-V4 use the
same command from PUB-V2. Run `npm run build`, the CLI and quality suites
above and `node scripts/check-fixtures.mjs`. Compare the final package
against the base and verify the digest and commit using PUB-H1.

#### Regression evidence

PUB-V1 landed in #58. The [version check](../../../scripts/check-cli-version.mjs)
compared the published CLI from `f1d8c8c` with the package built from
`eb57cb70` after #57. The changed Room checks kept the published version
`0.2.1`, so the check rejected it with exit 1. The `0.2.2` candidate in
`cd4ed1c` passed while that version was available. The same package with
only a new source commit skipped the registry lookup. An unavailable
registry produced `UNVERIFIED` with exit 2.

PUB-V2 and PUB-V3 cover these cases in the
[version tests](../../../node/test/cli-version.test.mjs) and the Node.js
job in [PR validation](../../../.github/workflows/validate.yml).
PUB-V4 records the [read-first workflow](../../../.github/copilot-instructions.md#read-first-workflow)
and [review evidence](../../../.github/copilot-instructions.md#cli-package-version-check).
Automation verifies the package. Reviewers assess the reported instructions
and applicable checks. Neither step publishes a release.

## Room action, settlement and history coverage

This extends Q-02, Q-05, Q-06, Q-08 and Q-09 under the [gameplay
profile](../../../protocol/gameplay.md) and [Room Host
contract](../../../protocol/room-host-v1.md#result-units-and-metrics).
The approved scope is local preflight evidence and repair guidance.
Keep the report lifecycle, safety limits and exit precedence above.
A trusted loopback response with a result participant outside the match
roster fails. A stable code path that cannot establish safety may require
verification. Never infer a host failure from a source pattern or require
every game to implement a history UI. No new required game file, package,
runtime, SDK API or wire contract. The CLI cannot verify deployment, remote
archive delivery, private playback or access to a specific player's history.

- [x] Single report, pure source analysis and existing loopback adapter.
- [x] No state changes or monetary calculations. Each run has fresh evidence.
- [x] Reuse SDK validators and scoped source snapshots. Changes stay under
  the existing file and function budgets. No third-party dependencies.
- [x] Verify findings, fixes, exit status, packaging, consumer documentation
  and false positives against controlled fixtures. Keep Preview separate.

| Work | Files and planned sizes in lines | Acceptance |
| --- | --- | --- |
| R1a | node/bin/room-check.mjs 134→166, node/test/room-check.test.mjs 132→196 | Check emitted participants against assigned match identities. A single real loser and a synthetic winner in the summary are valid. |
| R1b | node/bin/quality-room-worker.mjs 91→96, node/bin/quality-room.mjs 185→200, node/bin/report-findings.mjs 139→142, node/bin/report-guidance.mjs 162→180, node/test/quality-room.test.mjs 192→260 | Atomic worker/report contract. Propagate the roster failure through packaged preflight with a stable reason and no leaked participant data. |
| R2 | node/bin/quality-action-coverage.mjs 0→190, node/test/quality-action-coverage.test.mjs 0→100 | Correlate observed player dispatch with mutating reducer branches and declared modes. Cover queries, helpers, controllers and hybrid mode. |
| R3a | node/bin/quality-result-source.mjs 0→175, node/test/quality-result-source.test.mjs 0→100 | Distinguish mixed synthetic and assigned participants from filtered participants and summary-only opponent scores. |
| R3b | node/bin/quality-history-source.mjs 0→175, node/test/quality-history-source.test.mjs 0→100 | Distinguish silent failure on an archive history read from handled errors and legitimate empty responses. |
| R4a | node/bin/quality-source.mjs 490→530, node/bin/randseed.mjs 345→347, scripts/pack-cli.mjs 85→88, node/bin/report-guidance.mjs 180→230, node/test/quality-coverage-cli.test.mjs 0→145 | Atomic integration. Share bounded snapshots. Verify JSON and text, safe inspection, locations, exit precedence and legal controls. |
| R4b | README.md 185→192, docs/sdk-interface-levels.md 243→255 | Explain CLI scope and diagnostic limits in the copyable prompt and interface inventory. |
| R4c | protocol/quality/README.md 488→521, node/test/readme-prompt.test.mjs 385→400 | Verify author guidance on action and history assertions. |
| R5 | Q-09 release checks | Run Node tests and package smoke checks. Compare inspections of a pinned game, the earlier CLI and a repaired example. No publishing or target-host operations. |

R1 is the serial probe. R2, R3 and R4b/c depend on it. R4a integrates
R2 and R3 before R5. Run each module's named Node test after building
the SDK. Preserve inspection safety and legacy checks, fixes, findings
and exit precedence.

### Local acceptance evidence

R1–R4 passed at implementation commit `4faab4c`. On Linux with Node
24.14.1, `npm test` passed 488 tests with no skips. The shared fixture
check, package dry run and whitespace check passed. The CLI tests cover
a committed game fixture whose selected assertions pass while its
unclassified dispatch remains unverified. Separate cases cover roster
violations, accepted synthetic winners in summaries, swallowed history
errors and repaired controls. The diagnostic tests live in
`node/test/quality-coverage-cli.test.mjs` (208 lines), separate from
the integration code for the R4 change budget.

R5 verified the extracted local package on a pinned external source
snapshot without executing that game. Compared with the previous report,
the same snapshot added four action reviews, one settlement review and
one history review. These are source observations. A real host, specific
match, private Archive delivery and publication remain unverified.

## Managed Shell origin in hosted game source

This work starts from RandseedSDK main `3490ca0` without imports. The
browser package in Gamecreator owns runtime compatibility. Its document
channel supplies the Player Shell origin. The Shell and the Play iframe
have different origins. The hosted preflight rule applies to authored
browser integrations even when an override would match today. It does
not change SDK connection semantics, host permissions, the wire protocol,
server contracts or game state.

| Source evidence | Outcome | Author action |
| --- | --- | --- |
| Non-default Shell override or direct access to the private channel origin | `SOURCE_SHELL_ORIGIN_OVERRIDE` fails | Omit the Runtime option. Keep the Agent second argument as `undefined`. |
| Unresolved SDK options that may override the Shell | `SOURCE_SHELL_ORIGIN_UNVERIFIED` | Check the effective options and simplify the construction. |
| Room or Archive base pointing to a known foreign origin | `SOURCE_PLAY_BASE_URL_MISMATCH` fails | Use the game document's relative root. |
| Ambiguous Play base | `SOURCE_PLAY_BASE_URL_UNVERIFIED` | Verify the same origin and preserve any protected game path. |

Use the existing bounded source snapshot, report indexes and exit codes.
An unresolved source is not evidence of a runtime failure. A clean source
scan cannot establish the deployed Shell handshake, first playable frame,
Agent capability probe or session renewal. Verify those separately in
authorized Preview. No new quality file or release automation is required.

- [x] **B-CLI** — Verify the first failing and default fixtures, then check
  official imports and aliases, variable and indirect options, undefined
  defaults, Play roots and unrelated code. Package the source modules.
- [x] **C-DOCS** — Update guidance reached by the existing copyable prompt
  and cover the public CLI's text and JSON output
  with positive and negative committed fixtures.
- **PR61-REVIEW** — Keep the managed Shell and same-deployment Play rules
  in both copyable prompts. Verify the copied text independently of the
  linked guides and leave detailed migration examples in those guides.
- **B-CLI integration gate** — Run `npm test`, compare exact base and candidate
  archives with `scripts/check-cli-version.mjs`, and exercise the packed CLI in
  both inspection and build mode. Report the paired browser SDK revision.

The CLI inspects hosted source independently of deployment. It does not
authorize a release or run inside the existing deployment workflow.

Focused verification covered 54 cases on Node 24, including the linked
guides and committed v19 examples. The prompt review extends that coverage.
The paired Browser SDK work starts from Gamecreator dev `511f8940` and
targets version 0.19.0. Record the final candidate SHAs, registry check
and archive comparison in the PR before handoff. Release and hosted
acceptance require separate evidence.

## Retired npm distribution of the Node Server SDK

Baseline `29f5b7e4`. Both published registry versions of `@randseed/server-sdk`
are deprecated. The package name is still used for the supported
[Git installation](../../../node/README.md#install-from-github). CLI 0.2.4
reported an advisory on a direct registry dependency without an SDK plan.
Both inspection and full preflight must reject confirmed direct registry
use before dependency installation, including games with no quality plan.

Reuse the existing manifest reader, optional lock evidence and report
links. Emit `SERVER_SDK_NPM_DEPRECATED` once per affected declaration,
with a package location and a migration to a reviewed full Git commit.
Do not infer a registry install from the import name, a transitive package,
a workspace link or an unrelated source. Preserve the existing SDK pin
checks for other dependencies. The CLI reads local evidence only and
does not rewrite the game, fetch a dependency or contact npm for this check.
The Server SDK API, browser SDK, wire protocol and deployment remain unchanged.

| Task | Scope and acceptance |
| --- | --- |
| SERVER-NPM-1 | Reproduce the earlier unconfigured case. Check manifest and lock evidence, independent errors, and supported Git forms. |
| SERVER-NPM-2 | Verify a single blocking finding, guided repair and exit 1 from the real CLI. Check that unrelated projects retain their previous behavior. |
| SERVER-NPM-3 | Keep the help, copyable prompt, interface inventory and guides consistent with the required check. |
| SERVER-NPM-4 | Verify the clean package against the base, the published version list and isolated positive and negative fixtures in both scopes. Record exact evidence in the PR. |

## In-game purchase evidence

This supplements Q-04 and Q-07 at `29f5b7e4`. The existing assets example
checks its own inventory model. A counted assertion can pass without
running any game purchase code. In a committed full-stack example, the
released 0.2.4 CLI accepted an arithmetic assertion while the game granted
an item on `POSTED`. A real inventory assertion caught the early grant.

### Evidence boundaries

The game server owns the item, quote and inventory. The host owns payer
identity, payment status and delivery of trusted commands. The authoritative
input is a `PAYMENT_FULFILLED` command with the frozen order and event ID.
The game must apply that event at most once. The browser notification and
the purchase receipt do not authorize inventory changes.

| Prior evidence | Event and guard | Result and observable effect |
| --- | --- | --- |
| None | No declaration or recognized purchase use | Preserve the existing preflight behavior. |
| None | Selected purchases or recognized SDK purchase | Require independent payments evidence, even with an assets test. |
| Required | Inspection, missing bindings or sample-only model | UNVERIFIED. Do not call the game in inspection mode. |
| Required | Trusted build and supported production binding | Exercise game handlers using a synthetic transport and isolated storage. |
| Running | Independent observation contradicts the contract | FAIL. Report the broken invariant without exposing request contents. |
| Running | All checks verified | PASS for local evidence only. Hosted payment and game delivery remain separate checks. |

### Implementation and acceptance

- **P0-A** extends the existing command contract on the server. Node and
  Rust decode the same synthetic message and reject malformed recognized
  commands. Verify both public APIs, their documentation, the fixture and
  the distinction between a purchase request ID and a durable delivery key.
  Test retries, wrong scope, repeated events and inventory recovery.
- **P0-B1** reuses the version 1 plan and bounded production-source scan.
  Recognized calls with no plan, an unrelated plan or only assets evidence
  must not pass payment verification. Keep statistics, unrelated shopping
  code and games without purchases independent.
- **P0-B2** runs the evidence collector in the existing isolated scenario
  worker. Reject a self-reported pass, a sample and an assertion unrelated
  to game handlers as proof. Compare recorded requests and inventory before
  payment, after ambiguous replies, after fulfillment, on duplication and
  across restart. Exercise successful, declined, cancelled, insufficient,
  pending and retried orders. Use exact integer atomic units.
- **P0-B3** checks actionable text and JSON output, inspection versus a
  committed build, the installed package, examples and the AI prompt.
  Exercise both the early-grant regression and a conforming handler using
  the same verifier. Keep the deployment workflow unchanged.

Use `npm run build`, `npm test`, `node scripts/check-fixtures.mjs`,
`cargo test --locked -p randseed-game-sdk` and the clean base/candidate
CLI archive check above. Record the tested commits and evidence in the PR.
Use local synthetic data only. No production payment, account, inventory
or entitlement is created. Release and deployment require separate approval.

### Scope and rollout

This change adds no inventory table or migration. A game binds its existing
server-side purchase and command handlers, and injects an isolated purchase
transport and data store. Tests observe writes to that store. The projection
cannot attest to the game's production database, retention policy or actual
hosted deployment. A new handler instance exercises recovery in the test
process. A game promising cross-release items must separately test a new
runtime version against its retained inventory and processed event IDs.

The new payment checks can identify Rust source use. The current automated
payment driver loads a JavaScript-compatible production module. The Rust
build step does not expose the injection and observation points that driver
needs. A Rust-only game stays unverified here. Exercise its real
`GameServer::on_command` route with synthetic orders, write failures and
recovered state in the game's native tests. A second implementation in a
test fixture cannot substitute for that game code.

- [x] Identity and money remain host-owned. Fulfillment storage is game-owned.
- [x] Existing host messages and idempotency keys support both SDKs.
- [x] The independent quantity check uses bounded integers. Atomic amounts
  remain canonical decimal strings.
- [x] New evidence code uses separate source, binding, transport and
  scenario modules with focused test coverage. No new dependency is needed.
- [x] The shared command fixture, native router tests and host payload
  comparison cover the wire boundary. Production delivery requires a
  separate rollout and game acceptance.

### P0-4 — persistent game grants

This extends P0-A and P0-B2/B3 in PR #63 (`3e7d5c4` over main
`29f5b7e4`). Paired Gamecreator work starts at dev `562cc06f` and imports
the Room changes at tree `a57e6d83`. The game owns the inventory model.
The platform owns payment confirmation and the durable commit receipt. A
browser connection, generic write receipt, ordinary command return or test
counter cannot establish that an order changed an owner's inventory.

The SDK does not own the financial state machine or storage schema. The
Archive records an authenticated frozen order as REGISTERED. A successful
transaction stores player-bound game assets and transitions the order to
COMMITTED. A failed batch leaves it REGISTERED. Only a verified terminal
fault can seal an outstanding order for reconciliation. A late write cannot
change SEALED. Replaying a COMMITTED order returns its first receipt even
when current inventory has a different revision. The platform can confirm
a committed order while its player is offline.

| TODO and dependency | Implementation and source budget | Acceptance |
| --- | --- | --- |
| A4-S1 after Archive contract | Shared grant protocol and fixture, new files under 125 and 40 lines | Match the exact v1 event, scoped puts, original receipt and unsupported-host behavior. |
| A4-S2 after S1 | Node Game Data client 141→165, payment decoder 73→82, dedicated adapter and test under 105 and 120 | Reject malformed receipts and generic responses. Never fall back to a generic write. |
| A4-S3 after S1 | Rust Game Data 391→399, crate entry point 78→83, dedicated adapter and test under 145 and 132 | Verify the same fixture, wire fields and replay behavior in Rust. |
| A4-S4 after S2 | New local grant emulator under 150, binding 105→127, CLI pack 87→88 and pack test 181→190 | Verify scope, CAS, actual inventory writes, proof and installed verifier. |
| A4-S5 after S4 | Existing driver, evidence and runner under 170, 193 and 126. Keep fixtures and tests under 175 per file. | Observe failed writes, missing proof, dropped replies, retries and restarts. A successful legacy-only simulation leaves durable application unverified. |
| A4-S6 after S2, S3 and S5 | Update root prompt, API inventory, payment and Game Data guides, examples and assertions. | Compare IDE declarations and rustdoc with interface levels and inspect both CLI report formats. |

Run the Node build and payment, Game Data, CLI package and README tests,
`node scripts/check-fixtures.mjs`, the Rust payment and data suites, the
full SDK suites and the standalone CLI archive gate. Each atomic adapter,
paired fixture and directly related test group stays within 300 changed
lines. Game-specific SKU meaning still needs an independent inventory
projection. An offline pass cannot establish production retention,
host availability, or recovery of ambiguous historical grants.

## Guard v2 capability evidence

This correction extends Q-04, Q-05, Q-06, Q-08 and Q-09 at
`29f5b7e4c96a9dbfe769103cbed6f5764a17caa5`. A selected `clock` can pass
without exercising the staged manifest. The [Room contract](../../../protocol/room-host-v1.md)
keeps versionless action lists valid for legacy games. An explicit
`guardV2` claim requires stronger local evidence even without a gameplay
profile. This changes the CLI report and the local scenario contract for
that capability. Host protocols, SDK exports and game state stay unchanged.

- [x] **B1** Reuse the local Room integration request and SDK validators.
  Check the served version and action list separately from optional profile
  matching. Keep the checker and child result contract bounded. Cover
  versionless, wrong, invalid, valid and unobserved manifests. Never run
  unselected servers or run game code in read-only mode.
- [x] **B2** Verify committed fixtures, findings, guidance and exit codes
  across build and inspection. Preserve legacy compatibility.
- [x] **B3** Explain the evidence in CLI help, the quality guide, the
  consumer inventory and the copyable prompt. Keep local checks scoped
  to the observations they actually verify.
- [x] **B4** Exercise the standalone archive, compare exact source commits,
  verify the version against npm and run the Q-09 integration checks.
  Record release evidence on the PR. No npm publication is included.

The B1 tracer at `436bdfd` passed 60 focused tests. The approved second
gate requires original-Guard, receipt and state observations for a
representative guarded action when the plan opts into `guardV2`.

- [x] **G1** Verify the game-provided observations across four controlled
  delivery delays, changed state, applicable same-tick expiry and a duplicate.
- [x] **G2** Bind the evidence to a served action and a passing counted
  clock scenario. Preserve the independent gameplay profile check and
  leave missing evidence unverified.
- [x] **G3** Extend B2 with a packed regression for both gates and check
  failure precedence and privacy in both report formats.
- [x] **G4** Extend B3 with a tested migration example and document the
  opt-in's required observations, local scope and upgrade behavior.

The integration at `96e3a7f` passed 108 focused checks and 34 package
and documentation checks after incorporating upstream `5a691af`. The
packed regression exercised the [migration example](../../../protocol/quality/README.md#verify-guard-v2-in-clock)
on committed local fixtures. It checked exit 0 for a matching matrix,
exit 1 for a false claim or a contradiction, and exit 2 for missing
evidence. The CLI observes the manifest and checks consistency of the
game-supplied local observations. Hosted behavior requires separate
verification. See [PR #64](https://github.com/RandSeedOrg/RandseedSDK/pull/64)
for the final source commits, integration checks and package comparison.

### Adapt the evidence to the action

The initial implementation at `76d420f` assumed every delayed action
could still apply, had a deadline and would always change business state.
The revised CLI uses one representative state-based action from the
served list. Real-time controls are outside that claim. The game supplies
one consistent `evidence.policy` with its local samples. Omission preserves
the original seven-case contract.

- [x] **F1** Test all four delays against the declared `validForMs`.
  Delivery at or after a positive window must be rejected without added
  effects. Check same-tick expiry for timed actions. An explicit `null`
  means there is no deadline. A window of 100 ms or less also needs a
  successful immediate delivery so the test can replay an applied action.
  Only `idempotent: true` allows an applied action with unchanged state.
  Always check original guards, stale-state rejection and duplicate safety.
- [x] **F2** Align status guidance and consumer documentation with the
  opt-in behavior and use the revised contract in the clock example.
- [x] **F3** Run the documented scenario from the packed CLI with timed,
  untimed and idempotent game fixtures. Verify mixed and real-time games.
- [x] **F4** Repeat Q-09 and the package comparison for the updated PR.

The integrated runner at `ad65b3c` passed 113 checks, including hybrid
and pure real-time regression tests. The packed tests exercise the guide
with the original driver, 800 ms and 100 ms windows, an untimed action
and an idempotent success. They also reject late application and extra
effects after expiry. The CLI checks consistency with the supplied policy.
Game authors still need to verify the policy against the game rules.

### Check the authority behind time-based grants

The optional `authoritativeClock` capability extends the counted clock
scenario at `f0b527e`. It is independent of Guard evidence. Logical timers,
real-time controls and display-only dates need no grant scenario. The CLI
drives one local game adapter with synthetic timestamps. It checks supplied
observations without calling a hosted service or reading player data.

- [x] **A1** Compare one grant with its matching receipt and business state.
  Check calendar boundaries supplied by the fixture or compute a rolling
  cooldown from the successful grant. Prefer the Room sample to conflicting
  inputs. Exercise missing samples, changed client dates, restore and replay.
- [x] **A2** Wire the opt-in into clock execution and standalone packaging.
  Check Room clock prerequisites for the default source. Preserve other
  scenarios, including logical timers and independent Guard checks.
- [x] **A3** Review identifiable client calendar decisions conservatively.
  Keep uncertain source findings advisory and exclude display-only uses.
- [x] **A4** Explain the contract and test its runnable example with
  calendar and cooldown fixtures, unavailable evidence and contradictions.
- [x] **A5** Run Q-09 and the package comparison on the integrated change.
  Record the source, archive and CI results on PR #64 before review.

The integration at `8f4cacb` passed 88 focused checks. The packed
[clock example](../../../protocol/quality/README.md#verify-authoritative-clocks)
also exercises a midnight reset in Japan and a rolling 24-hour cooldown.
Treating the cooldown as a midnight reset fails. The driver supplies the
game observations and independent assertions on grant amounts. Verify
the installed host's time source, replay and storage separately.
