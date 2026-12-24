# Deployment preflight design

The command builds on the [integration prompt and v19 checklist](./preflight.md).
See the [quality preflight design](./quality.md) for source diagnostics and
opt-in local evidence after packaging.

## Scope and boundaries

A game repository deployment report is the primary model. A local Node
command reads an application-owned directory, resolves the v19 build plan,
and reports checks for the requested scope. Distribution uses the existing
Git SDK package and reviewed checkout. No new npm publication, dependency,
network API, host behavior change or deployment credential. Use Node 20+
to inspect. For a local build select a trusted Git checkout, Linux Node 22
or 24, and the game's tools. Workflow v19 uses Node 24. Use a matching
Node major for an explicit runtime in the local Room probe.
The default command authorizes dependency and build scripts.
Use `--read-only` for a current-file review without running those scripts. The temporary checkout protects the source workspace
from routine build writes. It does not sandbox arbitrary code.

The command entry point parses arguments, delegates to inspection or build,
then renders a report. Only filesystem and subprocess adapters touch disk or
start local programs. Validation and exit precedence are deterministic.
No downloaded workflow code is executed.

## Input, output and recovery

Use `randseed preflight` at the root of the trusted game repository. Also support
`node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight` before installing
the game's dependencies. Inspection reads current files without invoking game
tools. Build checks use the committed HEAD in a new disposable directory
and name that revision. Warn that uncommitted changes are excluded.
Pass only environment variables needed for builds and a synthetic game ID.
Avoid raw logs or sensitive payloads. Respect project separation, avoid
global package manager changes and always clean up owned temporary output.

Checks cover workflow version, package-manager precedence, npm fallback for
Bun-only exports, ambiguous locks, full-stack configuration and build script
selection. The default performs the applicable install, web build or static
entry validation, then the optional server build and v19 entrypoint checks.
A missing custom alias alone cannot prove a missing artifact. Report unsupported
workflow and packaging shapes honestly. Keep actual container startup and
authorized target verification independent of a build result.

A single report records scope, revision when known, stage, code, status and
redacted next action. Print readable output or one JSON document. Report
PASS for observed success, FAIL for confirmed defects (including npm
ERESOLVE), UNVERIFIED for missing tools, unsupported checks or unavailable
evidence, and N/A for inapplicable stages. Exit 1 if a selected required
check failed, otherwise 2 if required evidence is missing, otherwise 0.
Usage errors exit 2. Report skipped dependent stages with reasons. No
persistent jobs, retries or externally visible application mutations. Each
invocation is independent and retry creates a new temporary directory.

## Packaging boundary

Recreate the standard v19 package in the disposable area from the first
eligible regular entrypoint and the generated manifest. Check the archive
itself for the declared entry and matching manifest. Report custom archive
handling as unverified when the default path cannot reproduce it. A game
can select a synthetic local Room probe after packaging. Check container
startup and the Play host separately.

## Size and verification

At `9261a38`, the entry point and reporting use 161 lines, inspection
166, build execution 159 and packaging 188. The four focused test files
have 205, 134, 141 and 96 lines respectively. The package and lockfile
have 38 and 54 lines. The interface inventory and README have 141 and
243 lines.
No function above 60 lines or three nested control levels.

- [x] Single deployment report, no cross-domain access.
- [x] Isolated synchronous invocations and cleanup. Persistent state machine,
  idempotent writes and concurrent record transitions are N/A with no store.
- N/A for financial or value-bearing arithmetic. Exit codes use integers.
- [x] Estimated files and functions stay under the repository budgets.
- [x] Test static games, clean npm success and failure, lock order and Bun-only
  warnings, missing and present backend entrypoints, redacted JSON and exit
  precedence, non-mutating inspection, checkout dispatch and package contents.
  Cross-language wire changes are N/A. Target evidence remains distinct.

## Implementation and acceptance

Each slice is limited to 300 changed lines. Test ownership follows each
slice. Use the SDK checkout and its package only. No published dependency
or change to browser, Room, Rust or wire behavior. The interface inventory
and user-facing help describe each command option and default.

- [x] **DP-01** depends on CP-02. CLI contract and executable, new
  `node/bin/randseed.mjs` and `node/test/deploy-cli.test.mjs` (up to 145 lines
  each). Exercise read-only inspection, usage, JSON, stage and exit semantics
  via `node --test node/test/deploy-cli.test.mjs`. Unavailable implementation
  stages must stay unverified.
- [x] **DP-02** depends on DP-01. Pure v19 inspection and input checks,
  new `node/bin/deploy-plan.mjs` (about 180) and
  `node/test/deploy-plan.test.mjs` (about 95). Verify precedence, missing
  versions, malformed inputs, manifest boundaries and static/full-stack
  selection with `node --test node/test/deploy-plan.test.mjs`.
- [x] **DP-03** depends on DP-01. Temporary HEAD export and build process,
  new `node/bin/deploy-run.mjs` (about 165) and
  `node/test/deploy-run.test.mjs` (about 105). Check an isolated revision,
  install failures and redaction, dependencies and cleanup with
  `node --test node/test/deploy-run.test.mjs`.
- [x] **DP-04** depends on DP-01. v19 artifact checks and packaging, new
  `node/bin/deploy-artifacts.mjs` (about 150) and
  `node/test/deploy-artifacts.test.mjs` (about 105). Cover index, backend
  candidates, missing file, alias and archive with
  `node --test node/test/deploy-artifacts.test.mjs`.
- [x] **DP-05** depends on DP-02 through DP-04. Wire the command into
  `node/bin/randseed.mjs` and exercise the assembled CLI in
  `node/test/deploy-cli.test.mjs` (each up to 220 final lines). Verify
  static and full-stack success, bad dependency and missing bundle cases,
  untouched source, deterministic statuses and command output with
  `node --test node/test/deploy-*.test.mjs`.
- [x] **DP-06** depends on DP-05. Register command in `package.json` and
  `package-lock.json`. Ensure packaged files and binary work using
  `npm pack --dry-run --ignore-scripts --json` and direct invocation.
- [x] **DP-07** depends on DP-06. Synchronize the root `README.md` prompt
  and `docs/sdk-interface-levels.md`. Verify help, flags and documentation
  with `node --test node/test/readme-prompt.test.mjs node/test/deploy-*.test.mjs`,
  shared fixtures, package contents and the existing SDK checks.

## Initial verification record

[PR 48](https://github.com/RandSeedOrg/RandseedSDK/pull/48) builds on
[PR 47](https://github.com/RandSeedOrg/RandseedSDK/pull/47) at `77ed974`.

| Slice | Commit | Local evidence |
| --- | --- | --- |
| DP-01 | `2e37f61` | Five tests cover the entry point, read-only behavior, paths and usage. |
| DP-02 | `8dc4c9c` | Seven configuration tests plus original and corrected game inspections. |
| DP-03 | `5a8c09b` | Four runner tests with real Git export and stubbed tools. |
| DP-04 | `24c22ca` | Six artifact tests. A generated Node 24 package also passed the Gamecreator v19 Python validator. |
| DP-05 | `c455c37` | The CLI suite passed all 25 tests, including an injected npm conflict followed by real builds without and with a backend hook. |
| DP-06 | `21f37d8` | The packed SDK contained both executables and the helper modules. Help and static inspection worked after extraction. |
| DP-07 | `9261a38` | Linux Node 24.14.1 passed 28 focused tests and all 174 Node tests, shared fixtures, package dry run, prompt rendering and relative links. |

The command is distributed through a reviewed Git revision. No language
SDK method, wire format, or host behavior changed. Runtime startup, Room
integration and target deployment remain separate checks.

A separate three-revision game regression ran the actual CLI at `c455c37`.
The original Bun-only export failed with `NPM_PEER_CONFLICT` (exit 1).
With the resolved dependency and npm lockfile, frontend build succeeded
and packaging returned `PACKAGE_ENTRYPOINT_MISSING` (exit 1). Exposing the
existing Room build as `build:backend-bundle` yielded `PACKAGE_ARCHIVE_READY`
(exit 0). Two runs needed a longer outer test timeout. The game checkout
remained clean.

## Approved single-command revision

This revises the command and reporting contract in PR 48.
The initial implementation at `3c2f082` required an opt-in build. The
revised `randseed preflight` requests the whole trusted build and packaging
check for committed HEAD. Use `--read-only` to inspect current files without
executing game scripts. Retain `--build` for existing integrations. The
two modes conflict. JSON output remains optional in either mode.

Each report can now carry actionable fixes for a file and field. Separate
confirmed errors from conditional warnings. Only suggest a replacement from
specific npm evidence linked to a direct project dependency. Incomplete or
unsafe diagnostics require a generic next step without raw logs. No edits,
deployment, Room startup or automatic retries. There is no persistent job
state, numerical calculation, or change to a game API or protocol. The
temporary workspace isolates ordinary output and does not sandbox code.

Each change remains within 300 lines. The primary model is still the
deployment report. Verify the command line, structured output and SDK
inventory together. The execution and reporting boundaries remain local.

- [x] DP-08 follows DP-07. Update `node/bin/randseed.mjs` and
  `node/test/deploy-cli.test.mjs` (161 and 205 to about 210 and 250 lines)
  for the default, help and safe read-only contract. Verify with
  `node --test node/test/deploy-*.test.mjs`.
- [x] DP-09 follows DP-08. Add `node/bin/deploy-peer.mjs` and
  `node/test/deploy-peer.test.mjs` (about 150 and 100 lines). Exercise the
  verified npm format, non-matching evidence and redaction with
  `node --test node/test/deploy-peer.test.mjs`.
- [x] DP-10 follows DP-08. Add `node/bin/deploy-fixes.mjs` and
  `node/test/deploy-fixes.test.mjs` (about 120 and 100 lines). Verify
  lockfiles and conditional versus confirmed fixes with
  `node --test node/test/deploy-fixes.test.mjs`.
- [x] DP-11 follows DP-09 and DP-10. Integrate producers into
  `node/bin/randseed.mjs` and `node/bin/deploy-run.mjs` (both under 260 lines).
  Check `node --test node/test/deploy-*.test.mjs`.
- [x] DP-13 follows DP-08. Align the `README.md` prompt and
  `docs/sdk-interface-levels.md` (243 and 141 to about 245 and 150 lines)
  with the revised flags and fixes. Verify the rendered prompt and
  `node --test node/test/readme-prompt.test.mjs`.
- [x] DP-12 follows DP-11 and DP-13. Verify the combined output using
  `node/test/deploy-cli.test.mjs` and `node/test/readme-prompt.test.mjs`
  (about 320 and 90 lines). Repeat the three-revision game regression,
  `npm test`, `node scripts/check-fixtures.mjs` and a package smoke test.

### Single-command acceptance

The command and option changes are in `a66247e`. The lockfile and backend
guidance in `5a67719` and npm peer parser in `8670d53` feed the report through
`94b42f6`. The updated guidance in `ec5df1a` describes the final behavior.
The verification changes in `19a2be4` passed 41 focused tests, all 187
Node tests on Linux Node 24, shared fixtures and the packed CLI smoke test.
The packed command inspected a game without running its scripts.

The same command at `94b42f6` ran against three clean game revisions using
real npm. The original returned 1 with the direct esbuild declaration,
Vite's required peer range, the npm candidate and a conditional backend
warning. Correcting the dependencies returned 1 with a confirmed missing
entrypoint and the script alias suggestion. The corrected hook produced
a package and returned 0. The source directories stayed clean. Separate
tests cover redacted fallbacks and prevent invented version suggestions.
No deployment, Room check or target-host test was run.

## Browser output and npm lockfile validation

PR 48 landed on the former PR 47 branch after PR 47 had merged. The
changes below build on that verified snapshot restored to the main line
in [PR 49](https://github.com/RandSeedOrg/RandseedSDK/pull/49).

The same local deployment report now also checks the browser output against
[workflow v19](https://github.com/RandSeedOrg/Gamecreator/blob/4066843e2f3598bd6d37dae8e1c808365d3e9b69/docs/templates/randseed-deploy.yml#L558-L615).
Apply its four case-insensitive literal checks to all staged HTML and
JavaScript files, including dependency code. Report the relative asset
and blocked pattern, with instructions to trace the source and rebuild.
A successful build alone cannot establish browser compatibility.
When npm rejects a frozen install, distinguish lockfile drift from a peer
conflict. Include only bounded, validated examples of missing or invalid
entries. Preserve the existing exit codes, fix fields and skipped stages.

- [x] The only boundary is the committed game export, its local tools and
  the deployment report. Keep the existing trust model and read-only mode.
- [x] No changes to game APIs, IDE declarations, wire messages, hosts or
  browser SDK releases. The CLI inventory and prompt cover user-visible
  guidance. No new persistent operations or value calculations apply.
- [x] Keep existing files below 500 lines and changed functions within
  60 lines and three levels of control flow. Use no new dependencies.

### Implementation and acceptance

- [x] BR-00 restored the verified PR 48 snapshot in `cb3d884` on
  `9c8bae8`. All 41 focused tests passed and its tree matched `6fe506b`.
- [x] BR-01 and BR-02 checked the workflow against a real production
  bundle and 24 focused assertions. A source map attributed matches to
  game code and the browser SDK. Both remain subject to the same rule.
- [x] BR-03 extends `node/bin/deploy-artifacts.mjs` (188 to about 300 lines)
  and `node/test/deploy-artifacts.test.mjs` (96 to about 200). Test staged
  files, all script and HTML extensions, mixed case and nested output.
- [x] BR-04 extends `node/bin/deploy-run.mjs` (161 to about 240 lines)
  and `node/test/deploy-run.test.mjs` (141 to about 230). Test npm lock
  diagnostics, privacy, unrelated failures and the Git export boundary.
- [x] BR-05 aligns the single prompt in `README.md` and the CLI inventory
  in `docs/sdk-interface-levels.md` with the required v19 output checks.
- [x] BR-06 wires both checks into `node/bin/randseed.mjs` and
  `node/bin/deploy-fixes.mjs` (196 and 135 to about 215 and 140 lines).
  Check final output after backend scripts and avoid duplicate fixes.
- [x] BR-07 extends `node/test/deploy-cli.test.mjs` (299 to about 400)
  and `node/test/readme-prompt.test.mjs` (about 90 lines) to verify
  terminal and JSON reports, skipped stages, clean builds and the prompt.
  Run `node --test node/test/deploy-*.test.mjs node/test/readme-prompt.test.mjs`,
  `npm test`, `node scripts/check-fixtures.mjs`, and
  `npm pack --dry-run --ignore-scripts --json`. Verify the packed CLI and
  a real project before and after its lockfile repair.

### Browser and lockfile evidence

The README and inventory at `3496a4c` passed all four prompt checks.
The runner at `263a1c8` passed 44 focused tests. A replay of a real npm
diagnostic returned the correct 82 missing entries and zero invalid
entries. Browser checks at `0ae0ff4` passed 11 focused tests. Across 47
fixture cases the preflight and the original v19 static staging and
browser validation scripts agreed on acceptance or rejection.

At `35a86f4`, 49 focused tests passed. Real npm fixtures confirmed that
an initial violation skips backend work, a violation introduced by a
backend hook prevents packaging, and a clean build yields one final
browser verdict and a passing package check.

The integrated CLI passed 52 deployment and prompt tests, all 198 Node
tests, shared fixtures and package checks. Help, a static build and JSON
inspection worked with the extracted package. On Linux Node 24.24.0 and
npm 11.21.3, the original game revision failed with
`NPM_LOCKFILE_OUT_OF_SYNC` and 82 missing entries. After the lockfile
repair the install and frontend command succeeded. The new scan then
rejected `window.parent` in a generated chunk with `BROWSER_SHELL_ESCAPE`.
Both runs exited 1 and skipped dependent stages. This supersedes the
earlier packaging-only result for that integration. Browser SDK
compatibility, actual Room startup and deployment require separate work.

## Data-dependent Room recovery and scenario evidence

The [quality plan](./quality.md)
extends both CLI modes with bounded JS and TS source inspection. For the
storage path, trace an official Game Data read through a callback deadline
and into a dependent action's recovery path. A linked gap produces
`UNVERIFIED`. A timeout pattern with less context produces advice.

For selected cold-start, slow-io, and multi-room scenarios, inspect local
imports under `test/randseed`. Source evidence can identify a missing receipt
defaulted to a terminal outcome, a legacy Guard fallback for a declared
action, a forced retry, or a driver supplying its own client options and
send counts. A passing counted assertion remains reported as a local scenario
result. The linked evidence gap keeps the overall report `UNVERIFIED`.

Use the [recovery guide](../../../protocol/quality/README.md#verify-late-game-data-recovery)
for repair and acceptance. A trusted fixture advances normal events while a
successful read outlives its local wait budget. It observes retries, current
scope and revision, unrelated work, the Guard, and an authoritative receipt
for the freshly dispatched action. Deployments and target-host storage
behavior require independent evidence.
