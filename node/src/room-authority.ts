import { SdkProtocolError } from "./errors.js";

const maxGuardedActions = 64;
const invalidGuardedActionCharacter = /[^a-z0-9_]/;
const maxGuardedNameLength = 64;

export function validateGuardedActions(manifest: Record<string, unknown>): void {
  const hasVersion = Object.hasOwn(manifest, "guardedHumanActionsVersion");
  if (hasVersion && manifest.guardedHumanActionsVersion !== 2) {
    throw new SdkProtocolError("INVALID_MANIFEST", "guardedHumanActionsVersion must be 2 when provided.");
  }
  if (!hasVersion && !Object.hasOwn(manifest, "guardedHumanActions")) return;
  const actions = manifest.guardedHumanActions;
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > maxGuardedActions
    || !actions.every(name => typeof name === "string" && name.length > 0 && name.length <= maxGuardedNameLength
      && !invalidGuardedActionCharacter.test(name))
    || new Set(actions).size !== actions.length) {
    throw new SdkProtocolError("INVALID_MANIFEST", "guardedHumanActions must have 1 to 64 unique action names.");
  }
}

export function readServerTime(
  value: Record<string, unknown>,
  code: "INVALID_ACTION" | "INVALID_STREAM_MESSAGE",
): number | undefined {
  if (!Object.hasOwn(value, "serverTimeMs")) return undefined;
  const timestamp = value.serverTimeMs;
  if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new SdkProtocolError(code, "serverTimeMs must be a positive safe integer.");
  }
  return timestamp;
}
