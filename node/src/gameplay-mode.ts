import { SdkProtocolError } from "./errors.js";
import { validateGuardedActions } from "./room-authority.js";
import { isRecord } from "./validators.js";

type ActionLists = { stateBased: string[]; realTime: string[] | null };
type GuardedManifest = {
  guardedHumanActionsVersion?: 2;
  guardedHumanActions?: string[];
};

const MAX_ACTIONS = 64;
const MAX_ACTION_NAME_BYTES = 64;
const MAX_GUARD_BYTES = 128;

function invalidConfig(): never {
  throw new SdkProtocolError("INVALID_MANIFEST", "Invalid gameplay mode configuration.");
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function readActions(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_ACTIONS) return invalidConfig();
  const names = Array.from(value);
  validateGuardedActions({ guardedHumanActions: names });
  return names;
}

function readGameplay(config: unknown): ActionLists {
  if (!isRecord(config)) return invalidConfig();
  if (config.gameplayMode === "real-time" && exactKeys(config, ["gameplayMode"])) {
    return { stateBased: [], realTime: null };
  }
  if (!exactKeys(config, ["gameplayMode", "actions"])) return invalidConfig();
  if (config.gameplayMode === "state-based") {
    return { stateBased: readActions(config.actions), realTime: [] };
  }
  const actions = config.actions;
  if (config.gameplayMode !== "hybrid" || !isRecord(actions)
      || !exactKeys(actions, ["state-based", "real-time"])) return invalidConfig();
  const stateBased = readActions(actions["state-based"]);
  const realTime = readActions(actions["real-time"]);
  if (stateBased.some(name => realTime.includes(name))) return invalidConfig();
  return { stateBased, realTime };
}

function isActionName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ACTION_NAME_BYTES
    && !/[^a-z0-9_]/.test(value);
}

function isActionGuard(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_GUARD_BYTES
    && !/[^A-Za-z0-9._:-]/.test(value);
}

/**
 * **Interface level: Optional.** Build the guarded admission manifest fields
 * from a parsed gameplay configuration, required when calling this helper.
 * Real-time mode contributes no guard fields. An invalid configuration throws
 * `INVALID_MANIFEST`.
 * Omit this helper for games without a declaration. A host must support Guard
 * v2 before using the generated opt-in. This helper does not verify the host.
 */
export function gameplayManifest(config: unknown): GuardedManifest {
  const { stateBased } = readGameplay(config);
  return stateBased.length ? { guardedHumanActionsVersion: 2, guardedHumanActions: stateBased } : {};
}

/**
 * **Interface level: Optional.** Validate input for an opted-in gameplay
 * mode before applying any effect. This check requires a parsed configuration,
 * the reducer's actual action name, and the incoming data.
 * State-based actions require the independently computed authoritative guard,
 * even at the current tick. Real-time actions require both guards to be absent.
 * An invalid configuration throws `INVALID_MANIFEST`. An invalid input returns
 * false. Games that omit this helper still own their input and guard checks.
 * This helper does not authorize a player, validate game rules, or replay input.
 */
export function matchesGameplayAction(
  config: unknown,
  name: string,
  data: unknown,
  expectedGuard?: string,
): boolean {
  const { stateBased, realTime } = readGameplay(config);
  if (!isActionName(name) || !isRecord(data) || !Object.hasOwn(data, "action") || data.action !== name) return false;
  const hasGuard = Object.hasOwn(data, "actionGuard");
  if (stateBased.includes(name)) {
    return hasGuard && isActionGuard(expectedGuard) && data.actionGuard === expectedGuard;
  }
  return (realTime === null || realTime.includes(name)) && !hasGuard && expectedGuard === undefined;
}
