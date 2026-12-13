# Private roster readiness documentation tracker

**Task:** SDK-DOC-1
**Scope approval:** User requested documentation only and a RandSeedSDK `main` PR,
2026-11-29.
**Design:** [Room-host protocol](../../../protocol/room-host-v1.md), unversioned
documentation snapshot at `820ed83adc99f5f04348109a69f493afd5b98913`.
**Base / target:** RandSeedSDK `origin/main` at that commit / `main`.
**Status:** Published in [RandSeedSDK PR #27](https://github.com/RandSeedOrg/RandseedSDK/pull/27);
remote review and checks pending.

## Design card

- **RC-1:** The current Node Server SDK rejects private HTTP lifecycle requests
  missing the active `players` roster before invoking the game callback.
  Gamecreator's examined first-tick request does not include that field.
- **INV-1:** Trusted-host active membership, assigned seats, and game state are
  not interchangeable; private projections must match the applicable roster
  and never expose another player's private data.
- **INV-2:** Readiness includes more than the tick callback. Explain the known
  mismatch without attributing every `RUNTIME_TICK_FAILED` to it or promising
  that any particular deployment is compatible.
- **Decision:** Clarify the existing SDK/host contract and verification steps;
  no SDK behavior, public contract, platform code, package release, or
  deployment changes. A game-specific fallback is not an SDK guarantee.
- **Recovery:** Document failure diagnosis and version/host verification;
  deployment repair and cloud-data fallback are game-specific.
- **Evidence:** Existing Node private HTTP and Stream tests verify strict
  roster behavior. The user reports that their adapted game deployed
  successfully; independent deployment and game-source verification are
  **UNVERIFIED**.

## Architecture self-check

- [x] Primary model: room-host active roster; host-to-SDK boundary unchanged.
- N/A: No state machine, commands, concurrency, or persistence changes.
- N/A: No value-bearing numeric calculations.
- [x] Documentation only; no source files or functions are changed.
- [x] HTTP, Stream, privacy, and readiness guidance have explicit checks below.

## SDK-DOC-01 - Clarifying private roster and readiness guidance

- **Dependencies:** None. **Status:** locally complete and published; remote
  review and checks pending.
- **Owner:** One SDK documentation coder; coordinator owns this tracker.
- **Owned files:** `node/README.md` (473 -> approximately 525 lines) and
  `protocol/room-host-v1.md` (788 -> approximately 835 lines).
- **Budget:** At most 300 changed lines including related documentation.
- **Flow and scope:** Document `/init` using `config.players`; private HTTP
  `/tick`, `/onPlayerJoin`, `/onPlayerLeave`, and `/onCommand` using an explicit
  active roster; Join/Leave rosters represent the post-event state. Refer to
  the Stream hydrate contract, including an explicit empty roster where valid.
  Distinguish active players from reserved seats and explain strict private-view
  validation without suggesting canonical-state fallback.
- **Compatibility and failures:** The Node SDK validates the roster before
  invoking callbacks. Do not present an arbitrary `state.players` fallback as
  authoritative or as built-in SDK behavior. Explain that a host or adapter
  must provide a trustworthy roster and that game-specific adapters require
  their own join, leave, recovery, empty-roster, and privacy validation.
  Explain that `RUNTIME_TICK_FAILED` is not specific to this one cause; avoid
  implying the current platform host or every deployment has been fixed.
- **Acceptance:** Cross-check wording and examples against `node/src/server.ts`,
  `node/src/stream.ts`, and `protocol/session-stream-v1.md`; verify an omitted
  roster fails in private mode, event rosters are post-event, and no private
  view falls back to canonical state. Link this tracker from the design document.
- **Checks / owner:** SDK coder runs `git diff --check`, `npm run build`, and
  `node --test node/test/room-host-private.test.mjs node/test/stream.test.mjs`;
  record snapshot, environment, commands, exits, and results.
- **Integration / deployment:** Coordinator integrates the slice and records
  local evidence. PR to RandseedSDK `main`; no merge, package publication, or
  deployment. Gamecreator live runtime and independent game verification remain
  **UNVERIFIED**.

## Local and integration evidence

- SDK documentation slice integrated at `d626e8fadac661bc2b7379f1004592ad2293d30e`
  on base `820ed83adc99f5f04348109a69f493afd5b98913`. Local review found an
  overbroad inference about `WRONG_ROSTER`; correction `d626e8f` narrows it to
  missing-roster rejection. Correction re-review passed.
- Coder validation at `6a0b4818abade8c1e2dd9dbba51f7b28973270a5`, before the
  prose-only correction: `npm run build` exited 0 after `npm ci` restored the
  missing TypeScript dependency; `node --test node/test/room-host-private.test.mjs
  node/test/stream.test.mjs` exited 0 with 13 tests passed. Linux x86_64,
  Node v24.14.1, npm 11.11.0, TypeScript 5.8.3; lockfile SHA-256
  `9d33b33354697db4268836e7370b7c044247f702c543bfea0a1dce45ee45945b`.
  The correction changed only README prose, so build/test inputs are unchanged.
  `git diff --check` passed for both the correction and integrated docs.
- User-reported online deployment success is not independent validation of the
  game adapter, live host protocol, or other deployments. Deployment acceptance
  and general platform compatibility remain **UNVERIFIED**.

## Opt-in private roster follow-up

The approved follow-up extends the existing active-roster contract in
[Room Host v1](../../../protocol/room-host-v1.md#private-room-host-player-views).
It leaves public servers and legacy manifests unchanged. A new private package
can explicitly request `activeRosterVersion: 1`. The host owns the ordered
active roster and assigned seats, including after eviction. No SDK-owned
storage, payment, authentication or deployment changes are involved.

| Current membership | Event | Guard | Result | Required view keys |
| --- | --- | --- | --- | --- |
| Uninitialized | Init | Valid assigned seats | All assigned seats active | Initial roster |
| Inactive or assigned | Join | Existing seat or valid admission | Active once | Post-Join roster |
| Active | Leave | Authorized departure | Inactive, seat retained | Remaining active seats |
| Empty | Tick | Valid next tick without input | Empty | Explicit empty map |

- [x] SDK-SERVER-GUIDE on `0b43df9`. Local consumer preflight checks health
  identity, manifest, initialization, tick and the final departure. The
  known older host shape is a negative diagnostic. Reports leave target
  acceptance unverified.
- [x] SDK-ROSTER on `a03ea7e`. Node and Rust examples declare the capability.
  Tests cover legacy omission, invalid declarations and private projections.
  Both SDKs retain strict validation of supplied post-event membership.
  The local SDK revision `de9dd3d` passed 117 Node and 76 Rust tests,
  formatting, migration preflight, shared fixture checks and a package dry run.
  Both real services accepted conforming private requests and rejected the
  older missing-roster HTTP request with `400 WRONG_ROSTER`.
- [ ] Verify the new host through real HTTP and Stream callbacks, then
  validate an adapted game on the target deployment before release.
