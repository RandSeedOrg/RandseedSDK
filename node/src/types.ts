import type { AgentGameCapabilities } from "./agent-capabilities.js";
import type {
  AgentPlayerContract,
  AgentPlayerViewProjection,
  AgentPlayerViewRequest,
} from "./agent-player-view.js";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface GameManifest {
  title: string;
  version: string;
  /** Minimum assigned players required to start a match; at least 1 (a zero-player start is unsupported). */
  minPlayers: number;
  /** Maximum player-seat capacity, at least minPlayers; the room may start before it is full. */
  maxPlayers: number;
  tickRateHz: number;
  persistentTable: boolean;
  optionsSchema?: Record<string, unknown> | boolean;
  playerViewMode?: "private";
  /** Optional explicit v1 declaration; omitted means the room-host v1 default. */
  playerViewSchemaVersion?: 1;
  /** Requires a host with authoritative active membership separate from assigned seats. Private mode only. */
  activeRosterVersion?: 1;
  /** Explicit opt-in to v2 guarded human admission. */
  guardedHumanActionsVersion?: 2;
  guardedHumanActions?: string[];
  resultDefinition?: GameResultDefinition;
}

export type ResultMetricScope = "participant" | "team";
export type ResultOutcome = "win" | "loss" | "draw" | "push";

export type GameMetricAggregation =
  | "sum"
  | "min"
  | "max"
  | {
      type: "ratio";
      numeratorMetricId: string;
      denominatorMetricId: string;
    };

export interface GameMetricDefinition {
  id: string;
  scope: ResultMetricScope;
  unit: string;
  unitTypes: string[];
  aggregation: GameMetricAggregation;
}

export interface GameResultDefinition {
  version: string;
  unitTypes: string[];
  metrics: GameMetricDefinition[];
}

export interface GameResultParticipant {
  playerId: string;
  teamId?: string;
  outcome?: ResultOutcome;
  rank?: number;
  metrics: Record<string, number>;
}

export interface GameResultTeam {
  teamId: string;
  outcome?: ResultOutcome;
  rank?: number;
  metrics: Record<string, number>;
}

export interface GameResultCorrection {
  action: "replace" | "retract";
  supersedesEventId: string;
}

export interface GameResultEvent {
  schemaVersion: 1;
  eventId: string;
  matchId: string;
  unitId: string;
  unitType: string;
  rulesVersion: string;
  definitionVersion: string;
  occurredAt?: number;
  participants: GameResultParticipant[];
  teams?: GameResultTeam[];
  correction?: GameResultCorrection;
}

export interface MatchOptions {
  /** Legacy numeric seed retained for Mulberry32 compatibility. */
  seed?: number;
  /** Authoritative 32-byte match root seed encoded as 64 lowercase hex characters (`ChaCha20Rng`). */
  randomSeed?: string;
  /** Optional non-negative safe-integer index of `randomSeed` in the on-chain `random_oracle` canister. */
  randomSeedIndex?: number;
  [key: string]: unknown;
}

export interface MatchConfig {
  matchId: string;
  gameId: string;
  players: string[];
  matchSeq: number;
  options?: MatchOptions;
  carryover?: JsonValue;
  tickRateHz?: number;
}

export interface TickInput<TData = unknown> {
  playerId: string;
  data: TData;
  timestamp?: number;
  actionId?: string;
  actionSchemaId?: string;
}

export type GameActionOutcome = "applied" | "rejected";

export interface GameActionResult {
  actionId: string;
  status: GameActionOutcome;
  code?: string;
}

export interface GameCommand<TData = unknown> {
  type: string;
  data?: TData;
  issuer?: string;
  timestamp?: number;
}

export interface TickContext<TInput = unknown, TCommand = unknown> {
  tick: number;
  inputs: Array<TickInput<TInput>>;
  commands?: Array<GameCommand<TCommand>>;
  elapsedSeconds: number;
  /** Original host-sampled Unix epoch milliseconds, when supplied for this tick. */
  serverTimeMs?: number;
}

export interface InitResult<TState = unknown> {
  state: TState;
  playerViews?: Record<string, JsonValue>;
  broadcasts?: unknown[];
  joinable?: boolean;
  resultUnits?: GameResultEvent[];
}

export interface TickResult<TState = unknown> {
  state: TState;
  playerViews?: Record<string, JsonValue>;
  broadcasts?: unknown[];
  persist: boolean;
  joinable?: boolean;
  resultUnits?: GameResultEvent[];
  actionResults?: GameActionResult[];
}

export interface PlayerEventResult<TState = unknown> {
  state: TState;
  playerViews?: Record<string, JsonValue>;
  broadcasts?: unknown[];
  joinable?: boolean;
  resultUnits?: GameResultEvent[];
}

export type NextMatchMode = "auto_next_match" | "wait_for_ready" | "close_room";

export interface NextMatchPolicy {
  mode: NextMatchMode;
  timeoutMs: number;
  carryover?: JsonValue;
}

export interface MatchSummary {
  winnerPlayerId?: string;
  scores?: Record<string, number>;
  durationSeconds: number;
  customMetrics?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

export interface GameResult {
  over: boolean;
  summary?: MatchSummary;
  nextMatchPolicy?: NextMatchPolicy;
  resultUnits?: GameResultEvent[];
}

export interface CommandResult<TState = unknown> {
  state: TState;
  playerViews?: Record<string, JsonValue>;
  broadcasts?: unknown[];
  joinable?: boolean;
  resultUnits?: GameResultEvent[];
}

export type StreamDurability = "checkpoint" | "strict";

/** Optional host-verified invitation context for a Lobby entry request. */
export interface LobbyEntryInvitation {
  /** Required when invitation context is present. The issuer's game-scoped ID, 64 lowercase hexadecimal characters. */
  readonly issuerId: string;
  /** Required when invitation context is present. True for a named invitation and false for a general invitation. */
  readonly targeted: boolean;
}

/** Required decision input when an opted-in host asks about an exact Lobby entry. */
export interface LobbyEntryInput {
  /** Required game-scoped actor ID, 64 lowercase hexadecimal characters, verified by the host. */
  readonly playerId: string;
  /** Required opaque Lobby Match reference, 32 lowercase hexadecimal characters. */
  readonly reference: string;
  /** Required operation ID. Keep the same ID when the host retries the same entry. */
  readonly operationId: string;
  /** Optional verified invitation context. A request from a public listing omits it. */
  readonly invitation?: LobbyEntryInvitation;
}

/** Required response when the game handles an opted-in Lobby entry request. */
export interface LobbyEntryDecision {
  /** Required boolean. True permits the host to continue checking entry. False denies entry. */
  readonly allowed: boolean;
}

export interface GameServer<TState = unknown, TInput = unknown, TCommand = unknown> {
  agentCapabilities?(): Promise<AgentGameCapabilities | null> | AgentGameCapabilities | null;
  agentPlayerContract?(): Promise<AgentPlayerContract | null> | AgentPlayerContract | null;
  projectAgentPlayerView?(
    request: AgentPlayerViewRequest,
  ): Promise<AgentPlayerViewProjection> | AgentPlayerViewProjection;
  durability?: StreamDurability | (() => StreamDurability | undefined);
  manifest(): Promise<GameManifest> | GameManifest;
  init(config: MatchConfig): Promise<InitResult<TState>> | InitResult<TState>;
  tick(
    ctx: TickContext<TInput, TCommand>,
    state: TState,
    players?: readonly string[],
  ): Promise<TickResult<TState>> | TickResult<TState>;
  onPlayerJoin(
    playerId: string,
    state: TState,
    players?: readonly string[],
  ): Promise<PlayerEventResult<TState>> | PlayerEventResult<TState>;
  onPlayerLeave(
    playerId: string,
    state: TState,
    players?: readonly string[],
  ): Promise<PlayerEventResult<TState>> | PlayerEventResult<TState>;
  /**
   * Optional read-only decision for exact Lobby entry. Required when a compatible host opts in.
   * The host supplies committed state after initialization. Preserve state and use repeatable
   * decisions. Omission denies exact entry on a host that requires the callback.
   */
  authorizeLobbyEntry?(input: LobbyEntryInput, state: TState): LobbyEntryDecision | Promise<LobbyEntryDecision>;
  isGameOver(state: TState): Promise<GameResult> | GameResult;
  onCommand?(
    cmd: GameCommand<TCommand>,
    state: TState,
    players?: readonly string[],
  ): Promise<CommandResult<TState>> | CommandResult<TState>;
}

export interface PlatformSqlResponse {
  rows: Array<Record<string, unknown>>;
}

export interface PlatformBroadcastResponse {
  success: boolean;
  recipientCount: number;
}

export interface PlatformSendResponse {
  success: boolean;
  delivered: boolean;
}

export interface PlatformPlayerInfo {
  playerId: string;
  joinedAt: number;
  displayName?: string | null;
  avatarUrl?: string | null;
  isGameCreator?: boolean | null;
}

export interface PlatformPlayersResponse {
  players: PlatformPlayerInfo[];
}

export interface PlatformKvResponse<T = unknown> {
  value: T | null;
}

export interface PlatformKvMutationResponse {
  success: boolean;
}
