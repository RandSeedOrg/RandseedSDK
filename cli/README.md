# RandSeed CLI

Run deployment preflight from the game repository root. After an official
public release of this package, run:

```sh
npx --yes @randseed/cli@latest preflight --read-only --json
```

Read-only mode uses Node.js 20 or later and inspects the current files.
It does not install game dependencies or execute the game. The first
`npx` invocation can download and cache the CLI itself.

On a trusted game checkout, omit `--read-only` to build committed `HEAD`
in a temporary directory. Build mode requires Linux with Node.js 24, Git,
tar and the game's build tools. It runs applicable installation, build,
packaging and opted-in local checks. Use a disposable environment with no
production credentials. The temporary checkout does not sandbox game code.

Exit code 0 covers the selected verified checks. Exit code 1 means a failed
check. Exit code 2 means required evidence is unavailable or arguments are
invalid. Verify the target host separately.

The CLI is an optional tool for Node.js, Rust, and static games. It does
not change the game's Server SDK dependencies. Until the npm package is
available, use a trusted SDK checkout or the local bin from the Git Server SDK.
See the [deployment guide](https://github.com/RandSeedOrg/RandseedSDK#deployment-preflight)
for supported checks. Each packed artifact records its SDK commit in
`randseedSourceCommit`.
