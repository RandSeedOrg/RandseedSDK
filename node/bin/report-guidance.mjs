import { scenarioReview } from "./quality-guidance.mjs";
import { legacyServerGuidance } from "./quality-sdk.mjs";
import { dataRecoveryGuidance } from "./quality-data-recovery.mjs";
import { scenarioEvidenceGuidance } from "./quality-scenario-source.mjs";

const PREFLIGHT = "randseed preflight --json";
const SCENARIOS = new Set(["cold-start", "multi-room", "slow-io", "clock", "assets", "payments", "version-build"]);
const GAME_ASSERTIONS = "Exercise the game's actual code with synthetic inputs, local doubles for external services, and counted assertions.";
const COMMITTED_RUN = "Run full preflight from a trusted game checkout on committed HEAD.";
const ORIGIN_ACCEPTANCE = new Map([
  ...["SOURCE_SHELL_ORIGIN_OVERRIDE", "SOURCE_SHELL_ORIGIN_UNVERIFIED"].map(code => [code,
    "In authorized Preview, verify the applicable Shell handshake, the readiness signal after the first playable screen in game mode, and the signed-in Agent capability probe when enabled."]),
  ...["SOURCE_PLAY_BASE_URL_MISMATCH", "SOURCE_PLAY_BASE_URL_UNVERIFIED"].map(code => [code,
    "In authorized Preview, the affected Room or Archive request uses the game document origin and retains its deployed game path."]),
]);

const writeRead = {
  repairSteps: [
    "While the write is pending, keep actions that depend on this record unverified and leave unrelated actions available.",
    "After acknowledgment, reread the authoritative record and reject older revisions.",
    "Reconcile uncertain operations using their original identities without replaying them.",
  ],
  scenarios: ["cold-start"],
  tools: ["verifyWalletRecovery (protocol/quality/wallet-recovery.mjs) for wallet-dependent actions"],
  acceptanceCriteria: [
    "A pending write past the wait limit leaves dependent actions unverified and those actions produce no effects. Unrelated actions continue.",
    "After acknowledgment, a stale revision leaves dependent actions unverified until a fresh authoritative read.",
    "Recovery does not replay the uncertain operation. A new explicit intent applies once.",
  ],
};

const sourceGuidance = new Map([
  legacyServerGuidance,
  ...dataRecoveryGuidance,
  ...scenarioEvidenceGuidance,
  ["SOURCE_ROOM_CLOCK_REVIEW", {
    repairSteps: ["Account for elapsed time once across missing and recovered host samples. Keep elapsed time separate from persisted epoch time."],
    scenarios: ["clock"],
    acceptanceCriteria: [
      "Present, missing and recovered host samples deduct elapsed time exactly once.",
      "An empty tick refreshes the projected clock.",
    ],
  }],
  ["QUALITY_ROOM_RESULT_ROSTER_MISMATCH", {
    repairSteps: [
      "Use the current match ID and emit each assigned player at most once per Result Unit.",
      "Keep unallocated bot identities in game state or the match summary.",
    ],
    scenarios: ["cold-start", "clock"],
    acceptanceCriteria: [
      "Complete a synthetic human-versus-bot match and check Result Units from the terminal tick and game-over callback.",
      "Every emitted participant belongs to the assigned match roster, even if a player disconnected before settlement.",
      "A real player's loss remains valid when a synthetic bot is the winner in the summary.",
    ],
  }],
  ["SOURCE_ROOM_SETTLEMENT_REVIEW", {
    repairSteps: ["Preserve pending settlement across restart and make durable writes idempotent by match ID."],
    scenarios: ["cold-start", "slow-io"],
    acceptanceCriteria: [
      "Fail the final settlement write. Restart and retry from durable pending state without another tick.",
      "Retry and duplicate delivery produce each settlement effect exactly once for the same match ID.",
    ],
  }],
  ["ROOM_WRITE_READ_UNVERIFIED", writeRead],
  ["SOURCE_ROOM_READ_BUDGET_REVIEW", writeRead],
  ["SOURCE_ROOM_RECONNECT_REVIEW", {
    repairSteps: [
      "Enable input only when the current connection is ready and has a fresh authoritative snapshot.",
      "Discard events from old rooms and keep input locked after close.",
    ],
    scenarios: ["multi-room"],
    tools: ["verifyRoomConnectionLifecycle (protocol/quality/room-connection.mjs) with a verified target observation protocol"],
    acceptanceCriteria: [
      "Connection readiness and the fresh snapshot may arrive in either order. Input remains locked until both arrive.",
      "Late events from the previous room cannot update the active view or unlock input.",
      "An authoritative terminal snapshot received after close is visible while input stays locked.",
    ],
  }],
  ["SOURCE_ROOM_ACTION_COVERAGE", {
    repairSteps: [
      "Classify the Room input in the shared gameplay profile. Use an authoritative state guard for state-based actions or retain strict tick admission for intentional real-time actions.",
      "Verify that the client payload matches the action the server dispatches and checks before applying effects.",
    ],
    scenarios: ["clock", "multi-room"],
    acceptanceCriteria: [
      "A valid action settles with its matching authoritative receipt.",
      "A stale-state action or an expired strict-tick input produces no effects.",
    ],
  }],
  ["SOURCE_ROOM_RESULT_ROSTER", {
    repairSteps: [
      "Build Result Unit participants from the assigned match players.",
      "Preserve synthetic outcomes in the match summary and confirm Archive delivery separately from Game Data writes.",
    ],
    scenarios: ["cold-start", "clock"],
    acceptanceCriteria: [
      "Terminal tick and game-over output publish only assigned player identities in Result Units for the active match.",
      "A synthetic bot can still win without appearing as an assigned participant.",
    ],
  }],
  ["SOURCE_ROOM_HISTORY_READBACK", {
    repairSteps: [
      "Handle Archive read failures explicitly and preserve successful empty results as a distinct state.",
      "Keep the first authoritative terminal snapshot available to the matching player and verify the authorized history read after refresh.",
    ],
    scenarios: ["cold-start", "multi-room"],
    acceptanceCriteria: [
      "A committed match appears for the authorized player after refresh or restart.",
      "A failed read reports an error and allows bounded retry without creating a history record.",
    ],
  }],
  ["ROOM_GUARDED_ACTION_UNVERIFIED", {
    repairSteps: ["Send the declared data.action with the original data.actionGuard and retain game-owned input validation."],
    scenarios: ["clock"],
    acceptanceCriteria: [
      "The valid current-tick action applies and returns an authoritative result for the same action ID.",
      "The stale guard is rejected without effects.",
    ],
  }],
  ["MIXED_LOCKFILES", {
    repairSteps: [
      "Confirm which lockfile the game's workflow uses and check whether other tooling needs the remaining locks.",
      "Remove only lockfiles verified to be unused.",
    ],
    acceptanceCriteria: ["The committed lockfile selected by the workflow supports a clean dependency installation."],
  }],
]);

const environmentSteps = new Map([
  ["GIT_REVISION_UNAVAILABLE", "Use the root of a trusted Git checkout with a committed HEAD and Git available."],
  ["GIT_EXPORT_UNAVAILABLE", "Verify Git and tar are available and the temporary filesystem is writable."],
  ["BUILD_ENVIRONMENT_UNSUPPORTED", "Run on Linux with Node.js 22 or 24 and match the game's deployment toolchain."],
  ["BUILD_SNAPSHOT_UNAVAILABLE", "Check that the trusted committed snapshot can be exported into a writable temporary directory."],
  ["BUILD_WORKSPACE_UNAVAILABLE", "Verify the build can use a writable disposable workspace."],
  ["COMMAND_UNAVAILABLE", "Make the required tool for the reported step available in the trusted build environment."],
]);

function guidance({ repairSteps, scenarios = [], tools = [], acceptanceCriteria, command }) {
  return {
    repairSteps: [...repairSteps],
    verification: {
      scenarios: [...scenarios],
      tools: [...tools],
      acceptanceCriteria: [...acceptanceCriteria],
      ...(command && { command }),
    },
  };
}

function scenarioIds({ group, groups = [] }) {
  return [...new Set([...groups, group].filter(id => SCENARIOS.has(id)))];
}

function linkedActions(finding, report) {
  const actions = finding.fixIndexes.map(index => report.fixes[index])
    .filter(fix => fix?.code !== "REVIEW_CHECK" && typeof fix?.action === "string")
    .map(fix => fix.action);
  return [...new Set(actions)];
}

function skippedGuidance({ code }, scenarios) {
  let criterion = "The selected Room integration check runs against the verified backend package.";
  if (scenarios.length) criterion = "Every listed scenario runs against game code and passes its counted assertions.";
  if (code === "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED") {
    criterion = "The final Open Room browser build passes the membership transport check.";
  }
  return guidance({
    repairSteps: [COMMITTED_RUN],
    scenarios,
    acceptanceCriteria: [criterion],
    command: PREFLIGHT,
  });
}

export function guidanceFor(finding, report) {
  const { category, code } = finding;
  if (category === "PREVIEW_REQUIRED") {
    return guidance({
      repairSteps: ["Verify the same build in an authorized Sandbox or multi-account Preview."],
      acceptanceCriteria: [
        "The target host admits players, delivers the first authoritative snapshot, and handles game actions and reconnect.",
        "Record target-host evidence separately from local preflight.",
      ],
    });
  }
  const specific = sourceGuidance.get(code);
  if (specific) {
    const repairSteps = specific.scenarios ? [...specific.repairSteps, GAME_ASSERTIONS] : specific.repairSteps;
    return guidance({ ...specific, repairSteps, command: PREFLIGHT });
  }
  const scenarios = scenarioIds(finding);
  if (category === "READ_ONLY_SKIPPED") return skippedGuidance(finding, scenarios);
  const actions = linkedActions(finding, report);
  if (code === "PAYMENT_EVIDENCE_REQUIRED" || code === "PAYMENT_EVIDENCE_UNAVAILABLE"
    || code === "QUALITY_COVERAGE_MISSING" && finding.group === "purchases") {
    return guidance({
      repairSteps: actions,
      scenarios: ["payments"],
      acceptanceCriteria: ["Full preflight invokes the production purchase and fulfillment handlers with local doubles and verifies independently read inventory."],
      command: PREFLIGHT,
    });
  }
  if (category === "ENVIRONMENT_BLOCKED") {
    const repairSteps = actions.length ? actions : [
      environmentSteps.get(code) ?? "Resolve the reported prerequisite in the trusted build environment.",
    ];
    return guidance({
      repairSteps,
      acceptanceCriteria: ["The required environment is available and the affected check completes with evidence."],
      command: PREFLIGHT,
    });
  }
  if (code.startsWith("QUALITY_SCENARIO_") && scenarios.length) {
    return guidance({
      repairSteps: [...actions, GAME_ASSERTIONS],
      scenarios,
      acceptanceCriteria: code === "QUALITY_SCENARIO_FAILED"
        ? scenarios.map(scenarioReview)
        : ["The selected game-bound scenario completes with counted assertions."],
      command: PREFLIGHT,
    });
  }
  return guidance({
    repairSteps: actions.length ? actions : ["Review the reported finding and obtain evidence for the affected check."],
    acceptanceCriteria: [ORIGIN_ACCEPTANCE.get(code) ?? "Verify the reported condition against the affected artifact, configuration, or game behavior."],
    ...(actions.length && { command: PREFLIGHT }),
  });
}
