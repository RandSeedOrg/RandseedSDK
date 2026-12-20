# Game deployment preflight

This extends the [standalone prompt](../game-data/readiness-todos.md#standalone-ai-prompt--cp-01)
at `55ca4b624104806e610777e49547b53748e4e1f2`. Gamecreator workflow v19
at `a7a82c9f8b8ee4f52cba0a1a4fe9d1452f452194` defines how game repositories
build. The [Room CLI](../../../protocol/room-preflight.md) checks a running
local server. The SDK migration check exercises an example. Neither verifies
the game's clean install or output selection.

## Prompt and local build evidence

[ ] **CP-02** extends CP-01 in the [root README](../../../README.md), from
149 to about 215 lines. Keep a single copyable prompt and existing audit and
host checks. Describe the install order, plain static files, production build,
optional backend hook and actual packaged entrypoint. Distinguish the
available npm example from a proposed unified command. This documentation
change preserves SDK members, host behavior and wire contracts.

The documentation owner checks the prompt with
`node --test node/test/readme-prompt.test.mjs`, verifies the rendered block
and links, compares the commands to workflow v19 and runs
`node scripts/check-fixtures.mjs` and `git diff --check`. Exercise a trusted
npm example where the local Room build needs an alias. Check that a Bun-only
lockfile selects the npm fallback and that a prebuilt entrypoint needs no
alias. A local build leaves target-host behavior unverified.
