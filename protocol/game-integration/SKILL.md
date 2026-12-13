---
name: randseed-game-integration
description: Integrate or audit a RandSeed game, including multiplayer, game-owned data, and Sandbox acceptance.
---

# RandSeed Game Integration

Inspect the actual game and user request first. Identify its language, runtime,
deployment mode, installed SDK versions, and requested capabilities; do not
assume a Room, server, or particular SDK. Read only the applicable guides
below, using contracts and types matching the resolved versions.

## Choose workflows

- **Authoritative multiplayer migration:** use the
  [migration guide](../ai-multiplayer-migration.md). For human Room inputs,
  [choose guarded or strict per action](../ai-multiplayer-migration.md#choose-guarded-or-strict-room-actions).
- **Game-owned data, events, or reports:** use the
  [data integration guide](../game-data-integration.md).
- **SDK integration or audit:** use the
  [integration and acceptance guide](../sdk-integration-self-check-prompt.md).
  Run the [Room preflight](../room-preflight.md) against the current game's
  local server when applicable. Verify the deployed Sandbox only when requested
  and authorized. For Room diagnostics, follow the
  [panel instructions](../sdk-integration-self-check-prompt.md#sandbox-room-diagnostics).
- **Combined work:** use each relevant guide. Complete local migration checks
  before deployed acceptance. Static single-player games do not need a Room
  or server SDK unless they use those capabilities.

## Boundaries and evidence

- Keep gameplay authority and player identity on the trusted host; expose only
  public state and the recipient's own private data.
- Do not infer deployed behavior or availability from source, SDK methods, or
  successful builds. If evidence or access is unavailable, report
  `UNVERIFIED`; report inapplicable checks as `N/A` with a reason.
- Do not create platform endpoints, publish packages, deploy, test Public games,
  or exercise real-money flows without separate authorization. Never include
  credentials or private player data in reports.
- Report applicable checks as `PASS`, `FAIL`, `UNVERIFIED`, or `N/A`, with
  evidence and artifact identity. Do not equate queue acceptance or a timeout
  with an action's authoritative outcome.
