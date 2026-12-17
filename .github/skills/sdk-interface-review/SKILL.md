---
name: sdk-interface-review
description: Required workflow for planning, implementing, verifying, and reviewing changes that affect a public Randseed SDK interface.
---

# Randseed SDK interface review

## Check applicability

Compare the proposed change with the target branch during planning and review.
Apply this check when the change affects what game authors call, configure,
implement, or rely on. Include public exports, declarations, callbacks,
consumer guidance, and indirect changes to accepted wire fields, host opt-ins,
defaults, limits, errors, or release compatibility. A signature can remain
unchanged while the contract changes. For an internal-only or editorial change
with no SDK impact, record **N/A** with the reason.

## Required evidence for each affected interface

1. List the exact affected symbols and members using qualified names. Cover
   exports and public types, individual methods, configuration and payload
   fields, and callbacks. Trace indirect changes to the SDK members that
   consumers use. Cite the package or commit, supported languages and host
   versions, implementation or declaration, and the applicable protocol.
   Compare the behavior for existing and upgraded integrations.
2. Assign **Required**, **Recommended**, or **Optional** independently to
   each affected item. Explain the mode, capability, or opt-in that triggers
   the level. Describe the omission or default behavior, its consequence,
   and what happens on an unsupported host or when the interface rejects an
   operation. Include fallback or recovery where applicable. Distinguish a
   feature's prerequisites from the shape of values the SDK returns. An
   optional feature can have required fields or callbacks once selected.
   Record this in the [SDK interface inventory](../../../docs/sdk-interface-levels.md).
3. Align the IDE-facing API documentation with the inventory. For each
   affected Node.js item, check the JSDoc in the emitted declaration that the
   package exposes. For Rust, check the public item's rustdoc. Use the
   corresponding API documentation for any affected reference implementation.
   Verify that consumers see the level, its condition, and the omission or
   default behavior. Preserve existing API descriptions and deprecation notes.
   Use the [Node entry point](../../../node/src/index.ts) and
   [Rust crate entry point](../../../rust/randseed-game-sdk/src/lib.rs) to locate
   the public server surface, including public modules and re-exports.
4. In the same PR as a public SDK addition or contract change, update the
   inventory and root README. Update the README's single copyable integration
   and audit prompt so game authors can implement or check the affected items.
   Preserve standalone version, package, verification, and safety guidance
   and complete documentation URLs. Synchronize applicable examples and
   self-tests. See the [root README](../../../README.md).
5. Record paired PRs or exact commits and the responsible maintainer for
   cross-repository changes. For changes that affect `@randseed/game-sdk`,
   identify the corresponding Gamecreator work and verify the browser package
   and its declarations for the relevant version. Verify server changes
   against the affected implementations in this repository.

## Verify and record the result

Include the applicable items and checks in the implementation plan or
assignment. Verify the inventory and consumer-facing API documentation against
the built package or language reference and the applicable contract. Run
`node --test node/test/readme-prompt.test.mjs` for changes to the root README
contract guidance and the relevant API checks for the affected paths. The
prompt test covers the copyable block's structure and links. Record the
member-level review and IDE evidence separately. Report target-host behavior
separately from local results.

Record **FAIL** if an affected item is missing its level, trigger, or omission
impact, if its IDE guidance is missing or disagrees with the inventory, or if a public SDK
addition or contract change lacks its same-PR inventory, root README, or
copyable prompt update. Mark unavailable required evidence **UNVERIFIED** and
keep acceptance open. Missing or failing evidence blocks implementation
verification, Planner–Builder handoff and acceptance, and PR approval. Record
**N/A** with a specific reason when the change has no SDK impact.

| Example | Result |
| --- | --- |
| A new callback has no classification of its own | **FAIL** |
| A configuration default changes and the emitted JSDoc still describes the old default | **FAIL** |
| A changed wire opt-in leaves the root README or its copyable prompt unchanged | **FAIL** |
| A required host capability cannot be verified | **UNVERIFIED** |
| An internal logging refactor preserves all behavior visible to SDK users | **N/A**, with that reason |
