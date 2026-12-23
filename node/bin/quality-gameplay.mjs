import { readRegularFile } from "./quality-plan.mjs";

const CONFIG = "randseed.gameplay.json";
const SCENARIO = "test/randseed/clock.test.mjs";
const MAX_CONFIG_BYTES = 16 * 1024;
const [sdk, validators] = await Promise.all([
  import("../dist/gameplay-mode.js"), import("../dist/validators.js"),
]).catch(() => []);

const RESULTS = {
  invalid: ["FAIL", "GAMEPLAY_CONFIG_INVALID", "Gameplay configuration is invalid or unsafe to read.", CONFIG,
    "Commit a regular JSON file of at most 16 KiB with a supported gameplayMode and valid action lists."],
  unavailable: ["UNVERIFIED", "GAMEPLAY_CHECKER_UNAVAILABLE", "Gameplay validation requires the built Server SDK.", CONFIG,
    "Use the packaged CLI or build the trusted SDK checkout and rerun preflight."],
  missing: ["UNVERIFIED", "GAMEPLAY_EVIDENCE_MISSING", "The declared gameplay mode lacks complete local evidence.", SCENARIO,
    "Select the clock scenario. Call gameplay.checkManifest(actual) on the served manifest and gameplay.checkAction(name, data, expectedGuard) on each declared action (one action in real-time mode). Use actual sent data, count assertions, and rerun preflight on trusted HEAD."],
  manifest: ["FAIL", "GAMEPLAY_MANIFEST_MISMATCH", "The served Room manifest does not match the declared gameplay mode.", CONFIG,
    "Align the intended state-based Guard v2 list with the profile. Preserve existing guarded intents and leave a legacy manifest unprofiled until its migration is verified. A real-time profile requires a strict manifest with no guard fields. Check the served manifest again."],
  action: ["FAIL", "GAMEPLAY_ACTION_MISMATCH", "A submitted action does not match the declared gameplay mode.", SCENARIO,
    "Use createGameplayAction or check data.action against the reducer's action name. State-based data.actionGuard must equal the independently computed guard; real-time actions omit it. Capture the actual sendAction data and rerun preflight."],
  passed: ["PASS", "GAMEPLAY_LOCAL_MATCH", "Local assertions and sampled manifest and action data matched the gameplay profile. Target host and game rules remain unverified."],
};

export function reportGameplay(report, result) {
  const [status, code, message, file, action] = RESULTS[result];
  report.checks.push({ stage: "quality", group: "gameplay", status, code, message });
  if (action) report.fixes.push({ kind: status === "FAIL" ? "error" : "warning", code, file, reason: message, action });
}

export function inspectGameplay(root, report) {
  try {
    const { issue, contents } = readRegularFile(root, CONFIG, MAX_CONFIG_BYTES);
    if (issue === "missing") return null;
    if (issue) {
      reportGameplay(report, "invalid");
      return null;
    }
    const profile = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contents));
    if (!sdk) {
      reportGameplay(report, "unavailable");
      return null;
    }
    sdk.gameplayManifest(profile);
    return profile;
  } catch {
    reportGameplay(report, "invalid");
    return null;
  }
}

function manifestMatches(expected, actual) {
  try {
    validators.validateGameManifest(actual);
  } catch {
    return false;
  }
  const hasVersion = Object.hasOwn(actual, "guardedHumanActionsVersion");
  const hasActions = Object.hasOwn(actual, "guardedHumanActions");
  if (!Object.hasOwn(expected, "guardedHumanActions")) return !hasVersion && !hasActions;
  const names = actual.guardedHumanActions;
  return hasVersion && hasActions && actual.guardedHumanActionsVersion === 2 && Array.isArray(names)
    && names.length === expected.guardedHumanActions.length
    && expected.guardedHumanActions.every((name, index) => Object.hasOwn(names, index) && names[index] === name);
}

export function gameplayManifestMatches(profile, actual) {
  return Boolean(sdk) && manifestMatches(sdk.gameplayManifest(profile), actual);
}

function actionNames({ gameplayMode, actions }) {
  if (gameplayMode === "real-time") return [];
  return gameplayMode === "state-based" ? actions : [...actions["state-based"], ...actions["real-time"]];
}

export function createGameplayEvidence(profile) {
  const expected = sdk.gameplayManifest(profile);
  const required = actionNames(profile);
  const checked = new Set();
  let manifest = false;
  let failure;
  const api = Object.freeze({
    checkManifest(actual) {
      try {
        if (manifestMatches(expected, actual)) {
          manifest = true;
          return true;
        }
      } catch {
        // Keep data and accessor errors out of the report.
      }
      failure ??= "manifest";
      return false;
    },
    checkAction(name, data, expectedGuard) {
      try {
        if (sdk.matchesGameplayAction(profile, name, data, expectedGuard)) {
          if (required.length || !checked.size) checked.add(name);
          return true;
        }
      } catch {
        // Keep captured action values and accessor errors out of the report.
      }
      failure ??= "action";
      return false;
    },
  });
  return { api, result: () => failure ?? (manifest && checked.size > 0 && required.every(name => checked.has(name))
    ? "passed" : "missing") };
}
