---
name: sdk-interface-review
description: Required workflow for implementing or reviewing public Randseed SDK interface changes and matching contributor documentation.
---

# Randseed SDK interface review

Use this workflow for both implementation and review of changes to public
SDK exports or contracts. Compare the proposed changes with the target branch.
A public contract includes callable APIs and types, callbacks, accepted wire
fields, opt-ins, defaults, limits, error behavior, and release compatibility.
An internal-only change with no public effect can be **N/A** when the review
records why. If compatibility or applicability cannot be established, record
**UNVERIFIED** and keep an affected Required feature open.

## Required evidence for each public change

1. Inspect the affected exports, declarations, implementation, and protocol.
   Record the exact package or commit, languages, host prerequisites, and
   behavior for both existing and upgraded integrations. For cross-repository
   changes, record each paired PR or commit and its maintainer.
2. Update the [SDK interface inventory](../../../docs/sdk-interface-levels.md)
   in the same PR. For each affected API, choose **Required**, **Recommended**,
   or **Optional**, explain when that level applies, and state what happens
   if integration omits it or a host does not support it.
3. Update the root [README](../../../README.md) in the same PR. Reflect the
   affected interface guidance and update its single copyable integration and
   audit prompt so it tells game authors how to use or assess the change.
   Preserve standalone version, package, verification, and safety guidance
   and the complete documentation URLs. Link to language-specific details
   where helpful.
4. Synchronize affected examples and self-tests. Verify that README guidance
   matches the changed exports and wire behavior.
   Run the existing prompt test with
   `node --test node/test/readme-prompt.test.mjs` and the relevant API checks
   for the affected paths. Report documented but unverified target-host
   behavior separately from the local results.

## Acceptance gate

Record **FAIL** for an affected public change with missing classification or
omission impact, an unchanged root README, or a README update that leaves its
copyable prompt untouched. A failing change cannot pass implementation
verification, Planner–Builder handoff or acceptance, or PR review. A README
update alone cannot establish SDK or host support. For unrelated work, record
**N/A** with the specific reason in the PR or review. The existing prompt test
checks the prompt's standalone structure and links.

| Example | Result |
| --- | --- |
| New callback with no interface classification | **FAIL** |
| Changed wire opt-in with no root README update | **FAIL** |
| README notes the new opt-in but its prompt still omits it | **FAIL** |
| Internal-only logging refactor, with unchanged public behavior explained | **N/A** |
