# Deployment preflight design

**Approved scope, local inspection through packaging.** The command builds
on the [integration prompt and v19 checklist](./preflight.md).

## Scope and boundaries

A game repository deployment report is the primary model. A local Node
command reads an application-owned directory, resolves the v19 build plan,
and reports checks for the requested scope. Distribution uses the existing
Git SDK package and reviewed checkout. No new npm publication, dependency,
network API, host behavior change or deployment credential. Use Node 20+
to inspect. For a build select a trusted Git checkout, Linux Node 24 and its
package manager. The operator authorizes dependency and build scripts only
with the build flag. The temporary checkout protects the source workspace
from routine build writes. It does not sandbox arbitrary code.

The command entry point parses arguments, delegates to inspection or build,
then renders a report. Only filesystem and subprocess adapters touch disk or
start local programs. Validation and exit precedence are deterministic.
No downloaded workflow code is executed.

## Input, output and recovery

Use `randseed preflight [--build] [--json]` at the game root. Also support
`node /path/to/reviewed-sdk/node/bin/randseed.mjs preflight` before installing
the game's dependencies. Inspection reads current files without invoking game
tools. Build checks use the committed HEAD in a new disposable directory
and name that revision. Warn that uncommitted changes are excluded.
Pass only environment variables needed for builds and a synthetic game ID.
Avoid raw logs or sensitive payloads. Respect project separation, avoid
global package manager changes and always clean up owned temporary output.

Checks cover workflow version, package-manager precedence, npm fallback for
Bun-only exports, ambiguous locks, full-stack configuration and build script
selection. With --build, perform applicable install, web build or static
entry validation, then optional server build and check v19 entrypoint paths.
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
handling as unverified when the default path cannot reproduce it. No
external server, Room startup, or Play host is launched. Use the existing
Room preflight separately.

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

## Verification record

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
