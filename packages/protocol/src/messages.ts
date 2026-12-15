/**
 * Wire types shared by the game server and the web client.
 *
 * The one rule that matters more than any other in this file: a portfolio, a
 * fill, a cash balance or a position belongs to exactly one player until that
 * player is eliminated. Nothing in the public (broadcast) half of
 * `ServerMessage` carries position data, and `order_ack` / `portfolio` go to
 * one socket only. `apps/server/test/hidden.test.ts` asserts this over a full
 * simulated game, so the rule cannot quietly regress.
 */

import type {
  PortfolioFill,
  PortfolioMark,
  RealizedVolatility,
  RevealedPlayer,
  RiskReport,
  Standing,
  StormRoundState,
  StormWindow,
  TradeSide,
  TwapReason,
} from "@chum/core";
import type { SolanaCluster } from "./wallet-auth.js";

/**
 * Re-exported so a client has one import for the protocol and the shapes it
 * carries. These are the pure core types; nothing server-only leaks through.
 */
export type {
  DecisionBreakdown,
  DecisionKind,
  DecisionSummary,
  LargestConcentration,
  LiquidityExposureEntry,
  PortfolioFill,
  PortfolioMark,
  PositionMark,
  RealizedVolatility,
  RevealedPlayer,
  RiskReport,
  RiskReportOutcome,
  SlippageCostBreakdown,
  Standing,
  StormRoundState,
  StormWindow,
  TradeSide,
  TwapReason,
} from "@chum/core";

/** Bumped on any breaking wire change. The server refuses mismatched clients. */
export const PROTOCOL_VERSION = 1;

/** Replay is the default; Live polls Coingecko onchain token prices into a short TWAP. */
export type RoomMode = "replay" | "live";

/** `finished` rooms stay readable for the post-game report. */
export type RoomStatus = "lobby" | "running" | "finished";

/* ------------------------------------------------------------------ */
/* Public descriptors                                                  */
/* ------------------------------------------------------------------ */

/**
 * Everything a client may know about the replayed market. Historical prices are
 * real Coingecko candles; liquidity is a current reserve snapshot held constant
 * for the scenario and is flagged as such.
 */
export interface PublicScenarioSummary {
  id: string;
  label: string;
  kind: "crash" | "pump" | "live";
  symbol: string;
  mint: string;
  poolAddress: string;
  context: string;
  window: { start: string; end: string };
  candleCount: number;
  changePct: number;
  maxDrawdownPct: number;
  maxRunupPct: number;
  fetchedAt: string;
  source: "coingecko";
  attribution: string;
  /**
   * Plain-language disclosure shown in the room. Replay is a historical
   * single-token scenario, not a basket admission, and its liquidity figure is
   * a snapshot, so the room must say both things out loud.
   */
  disclosure: string;
}

/** A tradable pool snapshot for one mint. */
export interface PublicTokenSummary {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  /** USD reserve used for slippage. Constant snapshot in Replay; basket baseline in Live. */
  liquidityUsd: number;
  liquidityFetchedAt: string;
  /** True in Replay (snapshot); false in Live (uses TWAP window min reserve). */
  liquidityIsSnapshot: boolean;
  liquidityNote: string;
}

export type LiveFeedState = "standby" | "warming_up" | "ready" | "degraded" | "unavailable";

export interface PublicLiveMarket {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  dexId: string | null;
  /** Basket-admission pool liquidity (USD). Live rounds use TWAP window minimum reserve. */
  liquidityUsd: number;
  basketFetchedAt: string;
  source: "coingecko";
  attribution: string;
  disclosure: string;
}

export interface PublicLiveFeedInfo {
  enabled: boolean;
  state: LiveFeedState;
  reason: string | null;
  endpoint: string;
  pollMs: number;
  twapWindowMs: number;
  twapMinSamples: number;
  maxStalenessMs: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  markets: PublicLiveMarket[];
}

export interface PublicTwapStatus {
  available: boolean;
  reason: TwapReason | "no_liquidity" | "feed_unavailable" | null;
  message: string | null;
  windowMs: number;
  sampleCount: number;
  minSamples: number;
  coverageMs: number;
  newestSampleAt: string | null;
  newestSampleAgeMs: number | null;
  lastError: string | null;
}

export interface PublicPlayer {
  id: string;
  displayName: string;
  /** Join order; also the documented tie-break at a cut. */
  joinIndex: number;
  alive: boolean;
  connected: boolean;
  isHost: boolean;
  /** Verified Solana devnet wallet public key (base58), or null for guest/bot seats. */
  wallet?: string | null;
}

/** A price mark, identical for every player. Never includes holdings. */
export interface PublicPriceMark {
  mint: string;
  /** Null when Live mode has no valid TWAP mark (warming up, stale, or API unavailable). */
  priceUsd: number | null;
  /** Historical moment being replayed, or live mark wall-clock time. */
  scenarioTime: string;
  candleTimestamp: string;
  markAgeMs: number;
  /** True when the pool had no swap for this minute and the last close is held. */
  holding: boolean;
  /** Underlying Coingecko reserve snapshot (or TWAP window min reserve in Live) before any storm contraction. */
  baseLiquidityUsd: number;
  /** Effective pool liquidity for this round (scaled down during a storm; 0 when unavailable). */
  liquidityUsd: number;
  /** Recent 24h-equivalent realized volatility (%) from Coingecko OHLCV, or null while warming up. */
  realizedVolatilityPct: number | null;
  /** Number of candle-to-candle log returns in `realizedVolatilityPct`. */
  volatilitySampleCount: number;
  /** Seeded volatility storm state for this round. */
  storm: StormRoundState;
  /** Present in Live mode: TWAP window coverage and any honest unavailability reason. */
  twap?: PublicTwapStatus;
  source: string;
}

/** A ranked player at a cut. Public: the ranking is the point of the game. */
export interface PublicStanding extends Standing {
  displayName: string;
}

export interface PublicRoundState {
  round: number;
  totalRounds: number;
  /** Wall-clock deadline for the current round. */
  roundEndsAt: string;
  /** Which round the next cut settles at, or null when the game is finishing. */
  nextCutRound: number | null;
  /** 0..1 across the replay window. */
  progress: number;
  /** Historical time currently being replayed. */
  scenarioTime: string;
  mark: PublicPriceMark;
}

export interface PublicRoomState {
  id: string;
  mode: RoomMode;
  status: RoomStatus;
  hostId: string | null;
  createdAt: string;
  players: PublicPlayer[];
  minPlayers: number;
  maxPlayers: number;
  /** Rounds in the whole replay; known in the lobby too. */
  totalRounds: number;
  startingBankrollUsd: number;
  feeRate: number;
  /** How many players each scheduled cut removes. */
  cutCount: number;
  maxWinners: number;
  /** Rounds at which a cut settles. Public: the round timer shows the next one. */
  cutRounds: number[];
  tickMs: number;
  /** Seed used for deterministic storm scheduling. */
  stormSeed: string;
  /** Storms triggered so far (up to the current round); future storms stay hidden. */
  stormsTriggered: StormWindow[];
  scenario: PublicScenarioSummary;
  token: PublicTokenSummary;
  attribution: string;
  /** Null while the room is still in the lobby. */
  round: PublicRoundState | null;
  /** The requesting player's own seat state. Never another player's. */
  you?: PrivateSeat;
}

/** The private half of `room_state`: only ever sent to its owner. */
export interface PrivateSeat {
  playerId: string;
  alive: boolean;
  connected: boolean;
  cashUsd: number;
  fillCount: number;
  /** Verified Solana devnet wallet tied to this session, if signed in. */
  wallet?: string | null;
  /** Null before the first price mark exists. */
  portfolio: PortfolioMark | null;
  /** Private post-game risk report once eliminated or the room finishes. */
  riskReport?: RiskReport | null;
}

export interface PublicRoomSummary {
  id: string;
  mode: RoomMode;
  status: RoomStatus;
  scenarioId: string;
  scenarioLabel: string;
  symbol: string;
  playerCount: number;
  minPlayers: number;
  maxPlayers: number;
  hostId: string | null;
  round: number;
  totalRounds: number;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* Client -> server                                                    */
/* ------------------------------------------------------------------ */

export type ClientMessage =
  | { type: "ping" }
  | { type: "list_rooms" }
  | { type: "set_name"; displayName: string }
  | AuthWalletMessage
  | { type: "clear_wallet" }
  | CreateRoomMessage
  | JoinRoomMessage
  | { type: "leave_room" }
  | { type: "start_game" }
  | PlaceOrderMessage;

export interface AuthWalletMessage {
  type: "auth_wallet";
  /** Base58 Solana public key. */
  wallet: string;
  /** Base64 Ed25519 signature over `formatWalletAuthMessage(...)`. */
  signature: string;
  /** ISO timestamp included in the signed challenge. */
  issuedAt: string;
}

export interface CreateRoomMessage {
  type: "create_room";
  /** Defaults to "replay". */
  mode?: RoomMode;
  /** Required for replay mode. */
  scenarioId?: string;
  /** Required for live mode (token mint from `welcome.live.markets`). */
  mint?: string;
  /** Optional display name; also sets the creator's name. */
  displayName?: string;
  /** 4..16 per spec 6.3. Server clamps to its own limits. */
  maxPlayers?: number;
}

export interface JoinRoomMessage {
  type: "join_room";
  roomId: string;
  displayName?: string;
  /**
   * Reconnect to a seat after a dropped socket. Both values come from
   * `welcome`; a mismatched pair is rejected rather than stealing a seat.
   */
  resume?: { playerId: string; sessionToken: string };
}

export interface PlaceOrderMessage {
  type: "place_order";
  mint: string;
  side: TradeSide;
  /** Notional at the mid price, in paper USD. */
  sizeUsd: number;
  /** Echoed back on the ack so a client can match its own requests. */
  clientOrderId?: string;
}

export type ClientMessageType = ClientMessage["type"];

/* ------------------------------------------------------------------ */
/* Server -> client                                                    */
/* ------------------------------------------------------------------ */

export type ServerMessage =
  | WelcomeMessage
  | WalletAuthedMessage
  | { type: "room_list"; rooms: PublicRoomSummary[]; serverTime: string }
  | { type: "room_state"; room: PublicRoomState; serverTime: string }
  | {
      type: "round_started";
      roomId: string;
      round: number;
      totalRounds: number;
      roundEndsAt: string;
      nextCutRound: number | null;
      mark: PublicPriceMark;
      serverTime: string;
    }
  | {
      type: "live_mark";
      roomId: string;
      round: number;
      mark: PublicPriceMark;
      serverTime: string;
    }
  | {
      type: "live_status";
      live: PublicLiveFeedInfo;
      serverTime: string;
    }
  | {
      type: "portfolio";
      roomId: string;
      round: number;
      portfolio: PortfolioMark;
      serverTime: string;
    }
  | {
      type: "order_ack";
      roomId: string;
      round: number;
      clientOrderId: string | null;
      fill: PortfolioFill;
      serverTime: string;
    }
  | {
      type: "order_rejected";
      roomId: string;
      round: number;
      clientOrderId: string | null;
      code: string;
      message: string;
      serverTime: string;
    }
  | CutMessage
  | GameOverMessage
  | RiskReportMessage
  | MemoReceiptMessage
  | { type: "player_joined"; roomId: string; player: PublicPlayer; serverTime: string }
  | {
      type: "player_left";
      roomId: string;
      playerId: string;
      displayName: string;
      reason: "left" | "disconnected" | "forfeited";
      serverTime: string;
    }
  | { type: "error"; code: ServerErrorCode; message: string; requestType?: string; serverTime: string }
  | { type: "pong"; serverTime: string };

export interface WelcomeMessage {
  type: "welcome";
  protocolVersion: number;
  serverTime: string;
  /** Connection identity. Regenerated on every connection. */
  playerId: string;
  /** Present this with `playerId` to resume a seat after a reconnect. */
  sessionToken: string;
  /** Single-use server nonce bound to this connection for `auth_wallet`. */
  authNonce: string;
  solanaCluster: SolanaCluster;
  projectName: string;
  attribution: string;
  /** Scenarios a client may open a Replay room for. */
  scenarios: PublicScenarioSummary[];
  /** Live mode configuration, feed health, and admitted markets (optional for older callers). */
  live?: PublicLiveFeedInfo;
  limits: { minPlayers: number; maxPlayers: number; maxRooms: number };
}

export interface WalletAuthedMessage {
  type: "wallet_authed";
  playerId: string;
  wallet: string | null;
  cluster: SolanaCluster;
  serverTime: string;
}

/** A player revealed by a cut, with the name the room already shows. */
export interface PublicRevealedPlayer extends RevealedPlayer {
  displayName: string;
}

export interface CutMessage {
  type: "cut";
  roomId: string;
  round: number;
  /** Every player alive at this cut, best rank first. */
  standings: PublicStanding[];
  /**
   * Positions of the players eliminated by this cut, worst first. Survivors are
   * deliberately absent: their positions stay hidden until their own cut.
   */
  revealed: PublicRevealedPlayer[];
  /** What was asked for versus what the survivor floor allowed. */
  cut: { requested: number; applied: number };
  gameOver: boolean;
  serverTime: string;
}

export interface GameOverMessage {
  type: "game_over";
  roomId: string;
  round: number;
  totalRounds: number;
  roundsPlayed: number;
  winners: PublicStanding[];
  /** Survivors, best first. One to three players (spec 6.3). */
  standings: PublicStanding[];
  scenario: PublicScenarioSummary;
  attribution: string;
  serverTime: string;
}

/** Private post-game risk report (spec 6.6). Sent to one player only. */
export interface RiskReportMessage {
  type: "risk_report";
  roomId: string;
  report: RiskReport;
  serverTime: string;
}

/**
 * Post-game devnet Memo receipt (spec 6.7). Public: it carries no portfolio,
 * only the room id, a hash of the final standings and the transaction signature
 * anyone can look up. `status` is honest about failures: no signature is ever
 * invented, and a disabled writer reports `unavailable`.
 */
export type MemoReceiptStatus = "sent" | "failed" | "unavailable";

export interface MemoReceipt {
  roomId: string;
  round: number;
  totalRounds: number;
  playerCount: number;
  cluster: SolanaCluster;
  status: MemoReceiptStatus;
  /** Lowercase sha256 of `canonicalStandingsPayload` (see @chum/core). */
  standingsHash: string;
  /** Exact UTF-8 memo written on-chain (or that would have been written). */
  memo: string;
  signature: string | null;
  explorerUrl: string | null;
  /** Devnet public key that paid the fee. Public information. */
  feePayer: string | null;
  programId: string;
  /** Confirmation time, or null when nothing was written. */
  sentAt: string | null;
  /** Plain-language reason when status is not `sent`. */
  error: string | null;
}

export interface MemoReceiptMessage {
  type: "memo_receipt";
  roomId: string;
  receipt: MemoReceipt;
  serverTime: string;
}

export type ServerMessageType = ServerMessage["type"];

export type ServerErrorCode =
  | "INVALID_MESSAGE"
  | "UNKNOWN_TYPE"
  | "INVALID_FIELD"
  | "NOT_IN_ROOM"
  | "ALREADY_IN_ROOM"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_STARTED"
  | "NOT_HOST"
  | "NOT_ENOUGH_PLAYERS"
  | "GAME_NOT_RUNNING"
  | "ELIMINATED"
  | "UNKNOWN_TOKEN"
  | "UNKNOWN_SCENARIO"
  | "LIVE_UNAVAILABLE"
  | "TOO_MANY_ROOMS"
  | "AUTH_FAILED"
  | "INTERNAL_ERROR";

/**
 * Messages that must be built and sent per socket, never broadcast: they carry
 * the recipient's own seat (`room_state.you`), their own portfolio mark, or
 * their own fills. The server and the tests use this list to keep it that way.
 */
export const PRIVATE_SERVER_MESSAGE_TYPES = [
  "room_state",
  "portfolio",
  "order_ack",
  "order_rejected",
  "wallet_authed",
  "risk_report",
] as const;

export type PrivateServerMessage = Extract<
  ServerMessage,
  { type: (typeof PRIVATE_SERVER_MESSAGE_TYPES)[number] }
>;

export function isPrivateServerMessage(message: ServerMessage): message is PrivateServerMessage {
  return (PRIVATE_SERVER_MESSAGE_TYPES as readonly string[]).includes(message.type);
}
