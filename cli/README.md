# RandSeed CLI

Run deployment preflight from the root of a trusted game checkout after
committing the changes you want to verify. After an official public release
of this package, use the verified CLI release.

```sh
npx --yes @randseed/cli@latest preflight --json
```

The first `npx` invocation can download and cache the CLI itself. Preflight
builds committed `HEAD` in a temporary directory and runs applicable
installation, build, packaging, and opted-in local checks. This version
supports Linux with Node.js 22 or 24, Git, tar, and the game's build tools.
Workflow v19 and CLI `0.1.0` builds use Node.js 24. Use a disposable
environment with no production credentials. Game code can access the
environment outside the temporary directory. If a prerequisite prevents the
full run, report the affected checks as unverified and identify the blocker.

Build mode checks browser membership transport for v19 full-stack Open Room
deployments, including the default when the allocation policy is omitted.
See the [allocation and browser build guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#choose-a-room-allocation-policy).

Source findings can guide a Room connection review. Verify browser negotiation
and readiness separately on the target host using the
[Room connection guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/quality/README.md#design-room-entry-and-readiness).
Optionally set numeric `targetObservationProtocol` to `2` (v2) or `1`
(legacy v1) in `randseed.quality.json` for a verified target. A confirmed
source conflict fails. Missing evidence stays unverified. Without a
declaration, missing, wrong or unresolved options remain unverified for a
recognized official `RoomClient`. Address the reported source fix and rerun
on trusted committed code.

CLI `0.2.0` is the first release candidate that checks an optional
`randseed.gameplay.json`. Use the [gameplay mode guide](https://github.com/RandSeedOrg/RandseedSDK/blob/main/protocol/gameplay.md)
to select a mode and supply evidence through the existing `clock` scenario.
Full preflight checks the declaration and can verify the
manifest and captured input with game-bound assertions. Missing gameplay
evidence stays unverified.

Preflight reports `UNVERIFIED` when source links a declared guarded intent to
a payload missing `data.action`, or a bounded pending-write wait to an
authoritative read of the same record. Existing scenarios can still pass.
Follow the reported file and line, reproduce the outcome against the game
with synthetic data, commit a fix, and rerun the same preflight command.

Exit code 0 covers the selected verified checks. Exit code 1 means a failed
check. Exit code 2 means required evidence is unavailable or arguments are
invalid. Verify the target host separately.

The CLI is an optional tool for Node.js, Rust, and static games. It does
not change the game's Server SDK dependencies. Until the npm package is
available, use a trusted SDK checkout or the local bin from the Git Server SDK.
See the [deployment guide](https://github.com/RandSeedOrg/RandseedSDK#deployment-preflight)
for supported checks. Each packed artifact records its SDK commit in
`randseedSourceCommit`.

## Publish the CLI

The manual [npm publish workflow](https://github.com/RandSeedOrg/RandseedSDK/actions/workflows/npm-publish.yml)
releases only `@randseed/cli` to the public npm registry. Update the version
in `cli/package.json` through review before release. The private root
`@randseed/server-sdk` package is separate.

1. In **RandSeedOrg/RandseedSDK**, use **Settings → Environments → NPM Release**.
   Restrict deployments to the `main` branch and set required reviewers if
   available. Protect `main` as a separate repository safeguard.
2. The publish job uses `NPM_TOKEN` from **NPM Release**. Confirm the token
   has permission to create or publish `@randseed/cli`. Gamecreator's secrets
   do not transfer. The dispatch form has no token input, and verification
   runs without a token.
3. After the workflow is merged, open **Actions → npm publish → Run workflow**
   and select `main`. Use `npm_tag: latest` (default) or `npm_tag: beta`.
   Leave `publish` unchecked to build, test, and upload the verified tarball
   without publishing. The workflow binds the SDK source to the run's
   GitHub commit automatically.
4. To release, run the workflow with `publish` checked and the chosen tag.
   Review the version, source commit and SHA-256 in the verification job
   for that run before approving the environment. A separate dispatch can
   select a different commit. The publish job rechecks the same archive
   before using the token.

Use a new package version on every release. A local pack or successful
verification run does not put the package on the npm registry.
