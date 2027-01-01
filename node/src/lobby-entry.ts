import { SdkProtocolError } from "./errors.js";
import type { GameServer, JsonValue, LobbyEntryDecision, LobbyEntryInput, LobbyEntryInvitation } from "./types.js";
import { isRecord, validateJsonValue } from "./validators.js";

const PLAYER_ID_LENGTH = 64;
const REFERENCE_LENGTH = 32;
const MAX_OPERATION_ID_LENGTH = 128;

function hasFields(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  return required.every(field => Object.hasOwn(value, field))
    && Object.keys(value).every(field => required.includes(field) || optional.includes(field));
}

function isLowerHex(value: unknown, length: number): value is string {
  return typeof value === "string" && value.length === length && !/[^0-9a-f]/.test(value);
}

function isOperationId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= MAX_OPERATION_ID_LENGTH
    && !/[^A-Za-z0-9._:-]/.test(value);
}

function readInvitation(value: unknown): LobbyEntryInvitation {
  if (!isRecord(value) || !hasFields(value, ["issuerId", "targeted"])
    || !isLowerHex(value.issuerId, PLAYER_ID_LENGTH) || typeof value.targeted !== "boolean") {
    throw new SdkProtocolError("INVALID_REQUEST");
  }
  return { issuerId: value.issuerId, targeted: value.targeted };
}

function readInput(value: unknown): LobbyEntryInput {
  if (!isRecord(value) || !hasFields(value, ["playerId", "reference", "operationId"], ["invitation"])
    || !isLowerHex(value.playerId, PLAYER_ID_LENGTH) || !isLowerHex(value.reference, REFERENCE_LENGTH)
    || !isOperationId(value.operationId)) {
    throw new SdkProtocolError("INVALID_REQUEST");
  }
  const invitation = Object.hasOwn(value, "invitation") ? readInvitation(value.invitation) : undefined;
  return {
    playerId: value.playerId,
    reference: value.reference,
    operationId: value.operationId,
    ...(invitation === undefined ? {} : { invitation }),
  };
}

export function readLobbyEntryRequest(value: unknown): { input: LobbyEntryInput; state: JsonValue } {
  if (!isRecord(value) || !hasFields(value, ["input", "state"])) {
    throw new SdkProtocolError("INVALID_REQUEST");
  }
  const input = readInput(value.input);
  try {
    validateJsonValue(value.state);
  } catch {
    throw new SdkProtocolError("INVALID_REQUEST");
  }
  return { input, state: value.state };
}

function ownAllowed(value: unknown): boolean | undefined {
  try {
    if (!isRecord(value) || Reflect.ownKeys(value).length !== 1) return undefined;
    const allowed = Object.getOwnPropertyDescriptor(value, "allowed")?.value;
    return typeof allowed === "boolean" ? allowed : undefined;
  } catch {
    return undefined;
  }
}

export function readLobbyEntryDecision(value: unknown): LobbyEntryDecision {
  const allowed = ownAllowed(value);
  if (allowed === undefined) throw new SdkProtocolError("INVALID_RESULT");
  return { allowed };
}

function readAuthorizationCallback(
  game: Pick<GameServer, "authorizeLobbyEntry">,
): GameServer["authorizeLobbyEntry"] {
  try {
    return game.authorizeLobbyEntry;
  } catch {
    throw new SdkProtocolError("CALLBACK_FAILED");
  }
}

export async function requestLobbyEntryDecision(
  game: Pick<GameServer, "authorizeLobbyEntry">,
  readBody: () => Promise<unknown>,
): Promise<LobbyEntryDecision> {
  const authorize = readAuthorizationCallback(game);
  if (typeof authorize !== "function") throw new SdkProtocolError("UNSUPPORTED_FEATURE");

  const { input, state } = readLobbyEntryRequest(await readBody());
  let decision: unknown;
  try {
    decision = await authorize.call(game, input, state);
  } catch {
    throw new SdkProtocolError("CALLBACK_FAILED");
  }
  return readLobbyEntryDecision(decision);
}
