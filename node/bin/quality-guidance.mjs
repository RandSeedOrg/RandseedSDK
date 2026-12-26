const SCENARIO_REVIEW = {
  "cold-start": "For persisted games, inject a failed final settlement with no later tick. Restart from durable pending work and verify a retry and duplicate delivery apply each effect once. For games with wallets, verify a fresh read after write acknowledgment, release net-zero in-flight state, and reconcile uncertain operations without replay. Treat HTTP 202 as queued and match the authoritative receipt to the action ID. Assert stale or rejected actions have no effects and unrelated actions still work.",
  "multi-room": "For rooms with reconnect, deliver connection readiness and a validated snapshot in both orders. Ignore old connection events and display an authoritative terminal snapshot after close while input stays locked.",
  "slow-io": "For room callbacks with storage or network work, hold an I/O response pending while tick and join advance. Prevent late data for a prior room or member from changing the active view.",
  clock: "For timed gameplay, simulate a missing and recovered clock sample and assert elapsed time is counted once. Verify ordinary ticks refresh the player view. " +
    "For Guard v2, exercise one state-based action through delayed delivery, stale state, and replay of an applied delivery. " +
    "Test expiry before validation for timed actions. Compare matching receipts and authoritative state projections. Require rejection without extra effects after expiry.",
  assets: "For cross-room statistics, merge overlapping history pages by stable identity and preserve authoritative fields when an Archive record is sparse.",
  payments: "Bind production payment handlers and durable inventory to the offline descriptor. Verify POSTED without an item grant, stable retry identity, and authoritative fulfillment once across recovery and restart.",
  "version-build": "For hosted rooms, preserve the pinned runtime and complete allocated URL across reconnect. On an explicit scope change, test bounded recovery without replaying a potentially accepted action.",
};

export function scenarioReview(id) {
  return SCENARIO_REVIEW[id] ?? "";
}

export function adviseUnverifiedRoom(plan, report) {
  if (!plan?.backend || !report.checks.some(check => check.code === "QUALITY_NOT_CONFIGURED")) return;
  const reason = "A backend is configured but no local gameplay scenarios are selected. Room behavior remains unverified.";
  const action = [
    "Select applicable version 1 scenarios in randseed.quality.json. Bind test/randseed/<id>.test.mjs to your game code with synthetic data and counted assertions.",
    "For persistence, cold-start covers failed final settlement and restart without another tick.",
    "For reconnect, multi-room covers both readiness and snapshot orders and terminal snapshots after close.",
    "For storage-backed callbacks, slow-io covers progression when a read is pending.",
    "For timed actions, clock covers missing or recovered samples and stale views after ordinary ticks.",
    "For purchases, payments checks the production purchase and fulfillment handlers with offline evidence.",
    "For statistics, assets covers merging sparse archive records.",
    "For hosted rooms, version-build covers the pinned runtime, full URL and bounded scope-change recovery.",
  ].join(" ");
  report.fixes.push({
    kind: "warning", code: "QUALITY_ROOM_REVIEW", file: "randseed.quality.json", reason, action,
  });
}
