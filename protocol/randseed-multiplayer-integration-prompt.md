<a id="randseed-multiplayer-integration-prompt"></a>

# RandSeed Game Integration

The AI entry point is now the [RandSeed Game Integration skill](./game-integration/SKILL.md).
It selects only the workflows needed for the game, including game-owned data.
This page preserves existing links.

## Choose a workflow

See the [skill's workflow selection](./game-integration/SKILL.md#choose-workflows).

## Part I: Migrate a browser game to authoritative multiplayer

See the [multiplayer migration guide](./ai-multiplayer-migration.md).

### Migration checklist

See the [migration checklist](./ai-multiplayer-migration.md#migration-checklist).

### State and action mapping

See [state and action mapping](./ai-multiplayer-migration.md#state-and-action-mapping).

### Event ordering, reconnects, and replay

See [event ordering, reconnects, and replay](./ai-multiplayer-migration.md#event-ordering-reconnects-and-replay).

### State versions and match options

See [state versions and match options](./ai-multiplayer-migration.md#state-versions-and-match-options).

### Per-seat privacy

See [per-seat privacy](./ai-multiplayer-migration.md#per-seat-privacy).

### Terminal policy and errors

See [terminal policy and errors](./ai-multiplayer-migration.md#terminal-policy-and-errors).

### Example and preflight commands

See [examples and preflight commands](./ai-multiplayer-migration.md#example-and-preflight-commands).

## Part II: SDK integration and Sandbox acceptance

See the [SDK integration and Sandbox acceptance guide](./sdk-integration-self-check-prompt.md).

### 1. Establish scope and deployment provenance

See [scope and deployment provenance](./sdk-integration-self-check-prompt.md#1-establish-scope-and-deployment-provenance).

<a id="2-audit-the-browser-game-sdk-when-applicable"></a>

### 2. Verify the browser Game SDK (when applicable)

See [browser SDK verification](./sdk-integration-self-check-prompt.md#2-verify-the-browser-game-sdk-when-applicable).

<a id="3-audit-the-server-sdk-and-room-contract-only-when-applicable"></a>

### 3. Verify the server SDK and Room contract (only when applicable)

See [server SDK and Room contract verification](./sdk-integration-self-check-prompt.md#3-verify-the-server-sdk-and-room-contract-only-when-applicable).

### 4. Verify the actual Sandbox experience and collect evidence

See [Sandbox verification and evidence](./sdk-integration-self-check-prompt.md#4-verify-the-actual-sandbox-experience-and-collect-evidence).

### 5. Produce the acceptance report

See [acceptance report](./sdk-integration-self-check-prompt.md#5-produce-the-acceptance-report).
