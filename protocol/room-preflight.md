# Local Room Server preflight

Use the CLI with a local server that implements the Room Host v1 HTTP lifecycle,
regardless of its implementation language. For a Node game, verify the
[installed Git SDK](../node/README.md#install-from-github) against the
public repository URL and reviewed commit in the game lockfile. Check that
`./node_modules/.bin/randseed-room` resolves to that SDK's
`node/bin/room-check.mjs`. An older artifact can lack the CLI. If it does,
or if you are testing a Rust or other server, use a reviewed RandseedSDK
checkout and record its commit alongside the game artifact identity.
Keep unverified SDK identity separate from a passing local CLI run.

For the automatic `room` capability in deployment preflight, the staged
Node.js server runs with the major selected by `backend.runtime`. Bare
`node` and `nodejs` select 22. The CLI uses its matching interpreter first,
then checks trusted system `node22`, `node24`, or `node` candidates in
`/usr/bin` and `/usr/local/bin`. Runtime discovery does not download Node.js.
If none match, the probe reports `QUALITY_ROOM_RUNTIME_UNSUPPORTED` and
stays `UNVERIFIED`. Rerun under the required trusted Node.js major. The
manual commands below also support a disposable server you start yourself.

Run your own disposable server or unpacked runtime artifact without credentials,
external writes, or real player data. Start its normal entrypoint on a dedicated
loopback port. Use Node.js 20+ for the CLI and export the same
`RANDSEED_GAME_ID` and `PORT` in both terminals.

```sh
export RANDSEED_GAME_ID=local-game PORT=8080
./node_modules/.bin/randseed-room doctor
./node_modules/.bin/randseed-room validate
./node_modules/.bin/randseed-room integration
```

From the reviewed SDK checkout root after `npm ci`, use
`node node/bin/room-check.mjs` in place of the installed binary. `doctor`
checks local health and identity. `validate` also checks the actual manifest. Both commands only send GET requests. New
private games must declare `activeRosterVersion: 1` to pass readiness.
Public manifests follow the ordinary [Room Host v1 contract](./room-host-v1.md).

`integration` initializes a fresh synthetic match, ticks without input, validates
`/isGameOver` after each tick, and drives Leave through the final seat. Public
tick and Leave requests omit `players`. For private games it rejoins an
assigned seat, checks exact post-event view keys, and ticks the empty room with
`players: []` and `playerViews: {}`. The optional `PREFLIGHT_PLAYERS` JSON array
defaults to `["seat-a","seat-b"]` and must fit the manifest's bounds.
`PREFLIGHT_OPTIONS` is a JSON object and defaults to `{}`. Supply synthetic
values required by the game. A game that needs inputs at startup requires a
separate legal synthetic scenario.

The CLI reports local evidence and leaves the target host `UNVERIFIED`.

If the game uses `platform.data` or promises data that survives restarts and
releases, durable storage is `required`. For `platform.data`, have the
deployment owner confirm `GAME_DATA_STORE_ENABLED=true` on the target host.
In an authorized target environment, verify that a synthetic record can be
read after a container restart and from a new room on a new runtime release.
A missing durable path, disabled store, or lost record is `FAIL`. Missing
target evidence is `UNVERIFIED`. Both outcomes block release acceptance
when persistence is required. Follow the [required persistence check](./game-data-integration.md#required-persistence-check).

Use game-specific tests for non-idle actions and checks of each recipient's
view contents.

In authorized target Preview, verify the final artifact and health identity,
manifest, first usable browser snapshot, reconnect, and each critical action's
authoritative result. Verify that the host sends the actual active roster on
private HTTP callbacks and routes only each authenticated recipient's view.
A host that omits a required roster or sends the assigned roster in its place
blocks release. If using Stream, verify
[hydration and replay](./session-stream-v1.md#hydration-and-recovery), including
the final empty private checkpoint. Reconcile a pending or uncertain action
using its authoritative result before retrying.

## Verify an opted-in Lobby callback

For Node.js games that use exact Lobby entry, include `room` and `lobbyEntry`
in a local fixture's `randseed.quality.json` capabilities array. Keep its
scenarios and synthetic Room inputs. Run `randseed preflight --json` from
the trusted committed fixture root with a reviewed CLI build that supports
the selection. CLI 0.2.7 rejects this capability. Omit it from release
configuration until the deployment workflow and hosted checks support it.
The check uses the staged Node.js server and the state returned by `/init`.
It sends one synthetic listing request to `POST /authorizeLobbyEntry` on
loopback. Either `true` or `false` in the exact `{ "allowed": boolean }`
response proves the local HTTP contract. A missing callback, callback error
or invalid decision fails this check. Read-only preflight or unavailable
local execution leaves it `UNVERIFIED`. Existing manual `randseed-room` commands
continue to check the ordinary Room lifecycle.

Leave `lobbyEntry` out when exact entry is outside the game's scope. The
local selection does not activate the host capability. Verify listing,
invitations, denials and repeatable game decisions in game-specific tests.
Confirm the release's host capability and actual admission in authorized
Preview. See the [Lobby entry wire contract](./room-host-v1.md#optional-nodejs-lobby-entry-authorization).

## SDK checkout checks

Run these from the SDK repository root. They exercise the SDK checkout and its
examples. Use the CLI above separately for your own game's runtime.

- On Node.js 22.4+ or 24, the built-in WebSocket is available by default. Run
  `npm ci && npm run sdk:preflight`. Start the example with
  `RANDSEED_GAME_ID=local-game PORT=8080 node node/examples/authoritative-room.mjs`.
- Rust tests: `cargo fmt --all --check && cargo test --workspace --locked`.
  To start the private example, run
  `RANDSEED_GAME_ID=local-game PORT=8080 cargo run --locked -p randseed-game-sdk --example authoritative_room`.
