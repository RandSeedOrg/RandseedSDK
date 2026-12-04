import { PlatformDataClient } from './game-data.js';
import {
  defaultPurchaseErrorMessage,
  defaultPurchaseResultMessage,
} from "./platform-purchase-messages.js";
import type {
  PlatformSqlResponse,
  PlatformBroadcastResponse,
  PlatformSendResponse,
  PlatformPlayerInfo,
  PlatformPlayersResponse,
  PlatformKvResponse,
  PlatformKvMutationResponse,
} from "./types.js";

export interface PlatformClientOptions {
  fetch?: typeof fetch;
  vhostMap?: Record<string, string>;
}

export interface InGamePurchaseRequest {
  requestId: string;
  playerId: string;
  itemId: string;
  name: string;
  currency: "gcoin" | "bonus";
  amountAtomic: string;
}

export interface InGamePurchaseResponse {
  requestId: string;
  status: string;
  code?: string;
  userMessage?: string;
  gameId?: string;
  transactionId?: string;
  currency?: "gcoin" | "bonus";
  grossAtomic?: string;
  feeAtomic?: string;
  netAtomic?: string;
  createdAtMs?: number;
  businessState?: string;
  condition?: string;
  handoffState?: string;
}

const PURCHASE_REQUEST_FIELDS = new Set(["requestId", "playerId", "itemId", "name", "currency", "amountAtomic"]);
const PURCHASE_RESPONSE_FIELDS = new Set([
  "requestId", "status", "code", "userMessage", "gameId", "transactionId", "currency", "grossAtomic",
  "feeAtomic", "netAtomic", "createdAtMs", "businessState", "condition", "handoffState",
]);
const PURCHASE_RESPONSE_STRING_FIELDS = [
  "code", "userMessage", "gameId", "transactionId", "grossAtomic", "feeAtomic",
  "netAtomic", "businessState", "condition", "handoffState",
];
const MAX_ATOMIC_AMOUNT = 18_446_744_073_709_551_615n;
const PURCHASE_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_PURCHASE_USER_MESSAGE_LENGTH = 500;
const PURCHASE_TEXT_ENCODER = new TextEncoder();
const CONTROL_CHARACTERS = /\p{Cc}/u;

export class PlatformPurchaseError extends Error {
  readonly httpStatus: number;
  readonly code?: string;
  readonly userMessage: string;
  readonly retryable: boolean;

  constructor(httpStatus: number, code?: string, userMessage?: string) {
    const message = userMessage ?? defaultPurchaseErrorMessage(code, httpStatus);
    super(message);
    this.name = "PlatformPurchaseError";
    this.httpStatus = httpStatus;
    this.code = code;
    this.userMessage = message;
    this.retryable = httpStatus === 429 || (httpStatus >= 500 && httpStatus < 507);
  }
}

export class PlatformClient {
  readonly data: PlatformDataClient;
  private readonly customFetch: typeof fetch;
  private readonly vhostMap: Record<string, string>;

  constructor(options: PlatformClientOptions = {}) {
    this.customFetch = options.fetch || globalThis.fetch;
    this.vhostMap = options.vhostMap || {};
    this.data = new PlatformDataClient({ fetch: this.customFetch, vhostMap: this.vhostMap });
  }

  private resolveUrl(vhost: string, path: string): string {
    const base = this.vhostMap[vhost] || `http://${vhost}`;
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    return `${base}${cleanPath}`;
  }

  async sql(query: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    if (typeof query !== "string") {
      throw new Error("SQL query must be a string.");
    }
    if (!Array.isArray(params)) {
      throw new Error("SQL parameters must be an array.");
    }

    const response = await this.customFetch(this.resolveUrl("platform.db", "/sql"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql: query, params }),
    });
    if (!response.ok) {
      throw new Error(`Platform SQL query failed with HTTP ${response.status}.`);
    }

    const data = (await response.json()) as PlatformSqlResponse;
    return data.rows || [];
  }

  async broadcast(message: unknown): Promise<{ success: boolean; recipientCount: number }> {
    if (message === undefined || message === null) {
      throw new Error("A broadcast message is required.");
    }

    const response = await this.customFetch(this.resolveUrl("platform.broadcast", "/"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    if (!response.ok) {
      throw new Error(`Platform broadcast failed with HTTP ${response.status}.`);
    }

    const data = (await response.json()) as PlatformBroadcastResponse;
    return {
      success: Boolean(data.success),
      recipientCount: data.recipientCount ?? 0,
    };
  }

  async send(playerId: string, message: unknown): Promise<{ success: boolean; delivered: boolean }> {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
      throw new Error("A non-empty playerId is required.");
    }
    if (message === undefined || message === null) {
      throw new Error("A direct message is required.");
    }

    const response = await this.customFetch(this.resolveUrl("platform.send", "/"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId, message }),
    });
    if (!response.ok) {
      throw new Error(`Platform direct message failed with HTTP ${response.status}.`);
    }

    const data = (await response.json()) as PlatformSendResponse;
    return {
      success: Boolean(data.success),
      delivered: Boolean(data.delivered),
    };
  }

  /**
   * Submit a server-authored purchase for a player in the current room.
   * The room host verifies the player and derives game and creator identities.
   */
  async purchase(input: InGamePurchaseRequest): Promise<InGamePurchaseResponse> {
    const request = validatePurchaseRequest(input);
    const response = await this.customFetch(this.resolveUrl("platform.payments", "/purchase"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) {
      const details = parsePurchaseErrorBody(await response.text());
      throw new PlatformPurchaseError(response.status, details?.code, details?.userMessage);
    }

    const envelope: unknown = await response.json();
    const details = readPurchaseErrorDetails(envelope);
    if (details) {
      throw new PlatformPurchaseError(response.status, details.code, details.userMessage);
    }
    return parsePurchaseResponse(envelope, request.requestId);
  }

  async getPlayers(): Promise<PlatformPlayerInfo[]> {
    let response: Response;
    try {
      response = await this.customFetch(this.resolveUrl("platform.players", "/"), {
        method: "GET",
      });
    } catch (error) {
      throw new Error("Could not retrieve online players (transport failure).", { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Could not retrieve online players (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as PlatformPlayersResponse;
    const players: unknown = data?.players;
    const isValidPlayer = (player: unknown): player is Record<string, unknown> => {
      if (typeof player !== "object" || player === null || Array.isArray(player)) return false;
      const row = player as Record<string, unknown>;
      return typeof row.playerId === "string" && row.playerId.trim().length > 0
        && Number.isSafeInteger(row.joinedAt) && (row.joinedAt as number) >= 0;
    };
    if (!Array.isArray(players) || !players.every(isValidPlayer)) {
      throw new Error("Online player roster contains an invalid member.");
    }

    for (const [index, player] of players.entries()) {
      const row = player as Record<string, unknown>;
      if (row.displayName !== undefined && row.displayName !== null && typeof row.displayName !== "string") {
        throw new Error(`Online player roster member ${index} has an invalid displayName field.`);
      }
      if (row.avatarUrl !== undefined && row.avatarUrl !== null && typeof row.avatarUrl !== "string") {
        throw new Error(`Online player roster member ${index} has an invalid avatarUrl field.`);
      }
      if (row.isGameCreator !== undefined && row.isGameCreator !== null && typeof row.isGameCreator !== "boolean") {
        throw new Error(`Online player roster member ${index} has an invalid isGameCreator field.`);
      }
    }

    return players.map((player) => {
      const row = player as Record<string, unknown>;
      const safePlayer: PlatformPlayerInfo = {
        playerId: row.playerId as string,
        joinedAt: row.joinedAt as number,
      };
      if (row.displayName !== undefined) safePlayer.displayName = row.displayName as string | null;
      if (row.avatarUrl !== undefined) safePlayer.avatarUrl = row.avatarUrl as string | null;
      if (row.isGameCreator !== undefined) safePlayer.isGameCreator = row.isGameCreator as boolean | null;
      return safePlayer;
    });
  }

  async kvGet<T = unknown>(key: string): Promise<T | null> {
    if (typeof key !== "string" || key.length === 0) {
      throw new Error("A non-empty KV key is required.");
    }

    const response = await this.customFetch(
      this.resolveUrl("platform.kv", `/${encodeURIComponent(key)}`),
      { method: "GET" },
    );
    if (!response.ok) {
      throw new Error(`Could not read the KV value (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as PlatformKvResponse<T>;
    return data.value !== undefined ? data.value : null;
  }

  async kvPut(key: string, value: unknown): Promise<boolean> {
    if (typeof key !== "string" || key.length === 0) {
      throw new Error("A non-empty KV key is required.");
    }

    const response = await this.customFetch(
      this.resolveUrl("platform.kv", `/${encodeURIComponent(key)}`),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      },
    );
    if (!response.ok) {
      throw new Error(`Could not write the KV value (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as PlatformKvMutationResponse;
    return Boolean(data.success);
  }

  async kvDelete(key: string): Promise<boolean> {
    if (typeof key !== "string" || key.length === 0) {
      throw new Error("A non-empty KV key is required.");
    }

    const response = await this.customFetch(
      this.resolveUrl("platform.kv", `/${encodeURIComponent(key)}`),
      { method: "DELETE" },
    );
    if (!response.ok) {
      throw new Error(`Could not delete the KV value (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as PlatformKvMutationResponse;
    return Boolean(data.success);
  }
}

function validatePurchaseRequest(input: unknown): InGamePurchaseRequest {
  if (!isRecord(input)) {
    throw new Error("In-game purchase request must be an object");
  }
  if (Object.keys(input).some((field) => !PURCHASE_REQUEST_FIELDS.has(field))) {
    throw new Error("In-game purchase request contains unsupported fields");
  }

  const snapshot: Record<string, unknown> = {
    requestId: input.requestId,
    playerId: input.playerId,
    itemId: input.itemId,
    name: input.name,
    currency: input.currency,
    amountAtomic: input.amountAtomic,
  };
  validatePurchaseSnapshot(snapshot);
  return snapshot;
}

function validatePurchaseSnapshot(
  request: Record<string, unknown>,
): asserts request is Record<string, unknown> & InGamePurchaseRequest {
  if (!isUuid(request.requestId)) {
    throw new Error("In-game purchase requestId must be a UUID");
  }
  if (
    typeof request.playerId !== "string"
    || request.playerId.trim().length === 0
    || PURCHASE_TEXT_ENCODER.encode(request.playerId).byteLength > 128
    || CONTROL_CHARACTERS.test(request.playerId)
  ) {
    throw new Error("In-game purchase playerId is invalid");
  }
  if (!isItemId(request.itemId)) {
    throw new Error("In-game purchase itemId is invalid");
  }
  if (
    typeof request.name !== "string"
    || request.name.trim().length === 0
    || [...request.name].length > 160
    || CONTROL_CHARACTERS.test(request.name)
  ) {
    throw new Error("In-game purchase name is invalid");
  }
  if (request.currency !== "gcoin" && request.currency !== "bonus") {
    throw new Error("In-game purchase currency is invalid");
  }
  if (!isAtomicAmount(request.amountAtomic)) {
    throw new Error("In-game purchase amountAtomic must be a positive canonical integer");
  }
}

function parsePurchaseResponse(envelope: unknown, requestId: string): InGamePurchaseResponse {
  if (
    !isRecord(envelope)
    || Object.keys(envelope).some((field) => /principal/iu.test(field))
    || envelope.success !== true
    || !isRecord(envelope.data)
  ) {
    throw new Error("In-game purchase response is invalid");
  }

  const data = envelope.data;
  if (
    Object.keys(data).some((field) => !PURCHASE_RESPONSE_FIELDS.has(field))
    || data.requestId !== requestId
    || typeof data.status !== "string"
    || data.status.trim().length === 0
    || PURCHASE_RESPONSE_STRING_FIELDS.some(
      (field) => data[field] !== undefined && data[field] !== null && typeof data[field] !== "string",
    )
    || (data.code !== undefined && data.code !== null && !isPurchaseErrorCode(data.code))
    || (data.userMessage !== undefined && data.userMessage !== null && !isSafePurchaseUserMessage(data.userMessage))
    || (data.currency !== undefined && data.currency !== null && data.currency !== "gcoin" && data.currency !== "bonus")
    || (data.createdAtMs !== undefined
      && (typeof data.createdAtMs !== "number" || !Number.isSafeInteger(data.createdAtMs) || data.createdAtMs < 0))
  ) {
    throw new Error("In-game purchase response is invalid");
  }

  const result: Record<string, unknown> = { requestId: data.requestId, status: data.status };
  for (const field of PURCHASE_RESPONSE_STRING_FIELDS) {
    if (typeof data[field] === "string") result[field] = data[field];
  }
  result.userMessage = typeof data.userMessage === "string"
    ? data.userMessage
    : defaultPurchaseResultMessage(data.status, typeof data.code === "string" ? data.code : undefined);
  if (data.currency === "gcoin" || data.currency === "bonus") result.currency = data.currency;
  if (typeof data.createdAtMs === "number") result.createdAtMs = data.createdAtMs;
  return result as unknown as InGamePurchaseResponse;
}

function parsePurchaseErrorBody(body: string): { code?: string; userMessage?: string } | undefined {
  let envelope: unknown;
  try {
    envelope = JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  return readPurchaseErrorDetails(envelope);
}

function readPurchaseErrorDetails(
  envelope: unknown,
): { code?: string; userMessage?: string } | undefined {
  if (!isRecord(envelope) || envelope.success !== false) return undefined;
  const code = isPurchaseErrorCode(envelope.code) ? envelope.code : undefined;
  const userMessage = isSafePurchaseUserMessage(envelope.userMessage)
    ? envelope.userMessage
    : isSafePurchaseUserMessage(envelope.message)
      ? envelope.message
      : undefined;
  return { code, userMessage };
}

function isPurchaseErrorCode(value: unknown): value is string {
  return typeof value === "string" && PURCHASE_ERROR_CODE_PATTERN.test(value);
}

function isSafePurchaseUserMessage(value: unknown): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && [...value].length <= MAX_PURCHASE_USER_MESSAGE_LENGTH
    && !CONTROL_CHARACTERS.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}

function isItemId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function isAtomicAmount(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value)) {
    return false;
  }
  try {
    return BigInt(value) <= MAX_ATOMIC_AMOUNT;
  } catch {
    return false;
  }
}
