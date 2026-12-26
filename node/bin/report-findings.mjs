const SOURCE_GATES = new Map([
  ["ROOM_GUARDED_ACTION_UNVERIFIED", "SOURCE_ROOM_GUARDED_ACTION_REVIEW"],
  ["ROOM_WRITE_READ_UNVERIFIED", "SOURCE_ROOM_READ_BUDGET_REVIEW"],
]);
const OBSERVATION = new Set([
  "ROOM_OBSERVATION_TARGET_MATCH", "ROOM_OBSERVATION_TARGET_MISMATCH", "ROOM_OBSERVATION_TARGET_UNVERIFIED",
]);
const ROOM_TRANSPORT = new Set([
  "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED", "ROOM_MEMBERSHIP_TRANSPORT_READY",
  "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED", "ROOM_MEMBERSHIP_TRANSPORT_UNVERIFIED",
]);
const INSPECT_SKIPS = new Set([
  "QUALITY_SCENARIO_NOT_RUN", "QUALITY_ROOM_PACKAGE_UNAVAILABLE", "ROOM_MEMBERSHIP_TRANSPORT_BUILD_REQUIRED",
  "QUALITY_GUARD_V2_MANIFEST_UNVERIFIED",
]);
const ENVIRONMENT = new Set([
  "BUILD_ENVIRONMENT_UNSUPPORTED", "GIT_REVISION_UNAVAILABLE", "GIT_EXPORT_UNAVAILABLE",
  "BUILD_SNAPSHOT_UNAVAILABLE", "COMMAND_UNAVAILABLE", "BUILD_WORKSPACE_UNAVAILABLE",
  "QUALITY_ROOM_RUNTIME_UNSUPPORTED", "QUALITY_ROOM_CHECKER_UNAVAILABLE", "GAMEPLAY_CHECKER_UNAVAILABLE",
]);
const CODE_FAILURES = new Set([
  "BROWSER_SHELL_ESCAPE", "FRONTEND_INDEX_MISSING", "INDEX_HTML_HEAD_REQUIRED", "INDEX_HTML_RESERVED_META",
  "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED", "ROOM_OBSERVATION_TARGET_MISMATCH", "QUALITY_ROOM_CONTRACT_FAILED",
  "QUALITY_ROOM_RESULT_ROSTER_MISMATCH", "QUALITY_ROOM_GAMEPLAY_MANIFEST_MISMATCH",
  "QUALITY_GUARD_V2_MANIFEST_MISMATCH", "QUALITY_GUARD_V2_CASES_MISMATCH",
  "QUALITY_AUTHORITATIVE_CLOCK_MISMATCH",
  "GAMEPLAY_MANIFEST_MISMATCH", "GAMEPLAY_ACTION_MISMATCH",
  "QUALITY_SCENARIO_FAILED",
]);
const SDK_PIN_FIXES = new Set(["SDK_PIN_REQUIRED", "SDK_LOCK_PIN_MISMATCH"]);
const PREREQUISITE = "PREREQUISITE_UNAVAILABLE";
const blocking = check => check?.status === "FAIL" || check?.status === "UNVERIFIED";

export function matchesSourceGate(check, fix) {
  const review = SOURCE_GATES.get(check.code);
  return Boolean(review && check.file && check.line && fix.code === review
    && check.file === fix.file && check.line === fix.line);
}

function matchesFix(check, fix) {
  if (SOURCE_GATES.has(check.code)) return matchesSourceGate(check, fix);
  if (OBSERVATION.has(check.code)) {
    return fix.code === "SOURCE_ROOM_OBSERVATION_REVIEW" && (fix.kind === "error") === (check.status === "FAIL");
  }
  if (check.code === "NPM_PEER_CONFLICT" && fix.code === "NPM_LOCKFILE_REFRESH") return true;
  if (check.group === "sdk" && check.code === "SDK_PIN_MISMATCH" && check.status === "FAIL"
    && SDK_PIN_FIXES.has(fix.code)) return true;
  if (check.code !== fix.code || (fix.group && fix.group !== check.group)) return false;
  if (check.field && fix.field !== check.field) return false;
  const scenario = check.group && check.code.startsWith("QUALITY_SCENARIO_");
  const file = check.file ?? (scenario ? `test/randseed/${check.group}.test.mjs` : undefined);
  return (!file || fix.file === file) && (!check.line || fix.line === check.line);
}

function categoryFor(code, scope, check) {
  if (scope === "inspect" && INSPECT_SKIPS.has(code)) return "READ_ONLY_SKIPPED";
  if (ENVIRONMENT.has(code)) return "ENVIRONMENT_BLOCKED";
  if (SOURCE_GATES.has(code) || code.startsWith("SOURCE_") || CODE_FAILURES.has(code) && check?.status === "FAIL") {
    return "CODE_RISK";
  }
  if (check?.status === "UNVERIFIED" || code === "QUALITY_ROOM_REVIEW") return "VALIDATION_REQUIRED";
  return "CONFIG_WARNING";
}

function finding(scope, checkIndexes, fixIndexes, check, fix) {
  const code = check?.code ?? fix.code;
  const category = categoryFor(code, scope, check);
  const isBlocking = blocking(check);
  const priority = check?.status === "FAIL" || (isBlocking && category === "CODE_RISK")
    ? "P0" : isBlocking || category === "CODE_RISK" ? "P1" : "P2";
  const file = check?.file ?? fix?.file;
  const line = check?.line ?? fix?.line;
  const hasField = code === "SERVER_SDK_NPM_DEPRECATED" || /^(?:SOURCE_SHELL_ORIGIN|SOURCE_PLAY_BASE_URL)_/.test(code);
  const field = hasField ? check?.field ?? fix?.field : undefined;
  return {
    code, category, priority, blocking: isBlocking, checkIndexes, fixIndexes,
    ...(check?.paymentCase && { paymentCase: check.paymentCase }),
    ...(file && { file }), ...(line && { line }), ...(field && { field }), ...((check?.group ?? fix?.group) && { group: check?.group ?? fix.group }),
  };
}

function addScenarios(result, scenarios) {
  if (!scenarios.length) return;
  const [first] = scenarios;
  const groups = [...new Set(scenarios.map(item => item.group).filter(Boolean))];
  result.push({
    code: first.code, category: first.category, priority: first.priority, blocking: true,
    checkIndexes: scenarios.flatMap(item => item.checkIndexes),
    fixIndexes: scenarios.flatMap(item => item.fixIndexes), groups,
  });
}

function requiresPreview(checks, fixes) {
  return checks.some(check => check.group === "room" || OBSERVATION.has(check.code) || ROOM_TRANSPORT.has(check.code))
    || fixes.some(fix => ROOM_TRANSPORT.has(fix.code));
}

function fixSites(fixes, matches) {
  const sites = new Map();
  for (const index of matches) {
    const { file, line, field } = fixes[index];
    const site = JSON.stringify([file, line, field]);
    if (!sites.has(site)) sites.set(site, []);
    sites.get(site).push(index);
  }
  return sites.size ? [...sites.values()] : [[]];
}

export function buildFindings({ scope, checks, fixes }) {
  const result = [];
  const scenarios = [];
  const prerequisites = [];
  const skippedSnapshot = scope === "build" && checks.some(check =>
    check.stage === "workflow" && check.code === PREREQUISITE && check.status === "UNVERIFIED");
  const linked = new Set();
  for (const [index, check] of checks.entries()) {
    if (!blocking(check)) continue;
    const matches = fixes.flatMap((fix, i) => !linked.has(i) && matchesFix(check, fix) ? [i] : []);
    matches.forEach(i => linked.add(i));
    for (const site of fixSites(fixes, matches)) {
      const item = finding(scope, [index], site, check, fixes[site[0]]);
      if (item.category === "READ_ONLY_SKIPPED" && item.code === "QUALITY_SCENARIO_NOT_RUN") scenarios.push(item);
      else if (skippedSnapshot && item.code === PREREQUISITE) prerequisites.push(item);
      else result.push(item);
    }
  }
  addScenarios(result, scenarios);
  if (prerequisites.length) {
    result.push({
      ...prerequisites[0],
      checkIndexes: prerequisites.flatMap(item => item.checkIndexes),
      fixIndexes: prerequisites.flatMap(item => item.fixIndexes),
    });
  }
  for (const [index, fix] of fixes.entries()) {
    // The generic legacy fallback has no independent finding or precise source location.
    if (!linked.has(index) && fix.code !== "REVIEW_CHECK") result.push(finding(scope, [], [index], undefined, fix));
  }
  if (requiresPreview(checks, fixes)) {
    result.push({
      code: "ROOM_PREVIEW_REQUIRED", category: "PREVIEW_REQUIRED", priority: "P2",
      blocking: false, checkIndexes: [], fixIndexes: [],
    });
  }
  return result.sort((left, right) => left.priority.localeCompare(right.priority));
}
