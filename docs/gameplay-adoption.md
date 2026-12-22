# Gameplay mode adoption

The SDK adds an opt-in path for games that distinguish delayed state-based
decisions from frame-sensitive input. The [author guide](../protocol/gameplay.md)
covers the three modes and the shared declaration. Review the
[Server SDK draft](https://github.com/RandSeedOrg/RandseedSDK/pull/54) and
[Browser SDK draft](https://github.com/RandSeedOrg/Gamecreator/pull/675)
together for the end-to-end path.

## Contract

- The game owns one optional `randseed.gameplay.json`. Its mode leaves Room
  allocation, player count, tick cadence, and lifecycle to existing settings.
- Helpers consume the configuration and the game's action name and guard.
  Declared state-based actions use existing Guard v2 manifest fields. The
  game authenticates the actor, verifies intent, and enforces authoritative
  expiry before effects. Omission preserves historical behavior.
- The browser builder retains game-owned fields and adds the platform fields
  for the selected action. The existing transport and receipt contract
  applies. Reconcile uncertain effects before a new attempt.
- Preflight reads the declaration as local data. The trusted `clock` scenario
  can submit manifest and input evidence with game-bound assertions.
  Incomplete evidence stays unverified.
- Existing Room isolation and replay govern lifecycle and state ownership.
  A gameplay declaration adds no persistence or numeric calculations.

## Acceptance

Use a reviewed Server SDK revision and verify release availability. The
first candidates are Browser SDK `0.18.0` and CLI `0.2.0`. Record the exact
Browser SDK, Server SDK, CLI, and Play Worker revisions.

| Check | Evidence |
| --- | --- |
| Shared contract | Use the mode fixtures in the Node and Rust tests. Verify real-time sends omit guards and every state-based send carries its original guard. |
| Local input | Compare the complete served manifest and sampled browser payloads against the declaration. Bind the assertions to game code. |
| Compatibility | Exercise an existing project without the declaration. Preserve unrelated claim, purchase, and fulfillment routes, identifiers, guards, and receipts. |
| Package consumption | Verify both candidate packages with local pack and consumer checks. Check emitted TypeScript declarations and Rust documentation. |

In an authorized Preview with explicit Guard v2 support, exercise an unchanged
unexpired synthetic action at least two ticks late, a changed or expired
action, and a future tick. Verify matching action receipts and absence of
rejected effects. Keep environment-specific evidence separate from local tests.

## Future identity capabilities

Lobby presence and profile access need a separate host and authorization
contract covering audience, consent, minimum profile data, revocation, and
session changes. Room membership remains gameplay admission.
