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
| Source hints | JS, TS or direct npm dependency risk | Advisory fix with rule code and bounded location. Review the implementation and build separately. |
| Unconfigured game | No quality plan | N/A for local game scenarios. The existing deployment exit status stands. |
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
