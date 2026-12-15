/**
 * A single game room: lobby, tick loop, orders, cuts.
 *
 * The room is the only place where portfolios live. It is deliberately free of
 * timers, sockets and process state: `tick()` is called by `GameServer` on an
 * interval, and every outbound message is queued in an outbox that the server
 * drains. That makes a whole game reproducible in a unit test with no clock and
 * no network, which is how the hidden-position and cut behaviour are verified.
 *
 * Hidden positions are enforced structurally, not by convention:
 * - `snapshot()` returns `PublicRoomState`, which has no position fields.
 * - Portfolio marks and fill receipts are only ever queued with
 *   `audience: "player"` for the owning player.
 * - A cut reveals the positions of the players it eliminated, and nobody else.
 */

import {
  applyFill,
  buildRiskReport,
  buildStormSchedule,
  createPortfolio,
  evaluateStormRound,
  markPortfolio,
  rankStandings,
  resolveCut,
  revealEliminated,
  type Portfolio,
  type PortfolioFill,
  type PortfolioMark,
  type ReplayPlayback,
  type ReplayTick,
  type RiskReport,
  type RiskReportOutcome,
  type Standing,
  type StormRoundEvaluation,
  type StormSchedule,
  type TokenMark,
  type TradeSide,
} from "@chum/core";
import type {
  PrivateSeat,
  PublicPlayer,
  PublicPriceMark,
  PublicRoomState,
  PublicRoomSummary,
  PublicScenarioSummary,
  PublicStanding,
  PublicTokenSummary,
  RoomStatus,
  ServerErrorCode,
  ServerMessage,
} from "@chum/protocol";

/** Stamped on every mark and fill receipt so a replay price is never mistaken for a live one. */
export const REPLAY_PRICE_SOURCE = "coingecko:replay";

/** Largest room the UI is built for (spec 6.3). */
export const MAX_ROOM_PLAYERS = 16;

/** Spec 6.3 says 4 to 16 players; lower values exist for local bot runs. */
export const MIN_ROOM_PLAYERS = 2;

export interface RoomLimits {
  minPlayers: number;
  maxPlayers: number;
  startingBankrollUsd: number;
  /** Players removed by each scheduled cut. */
  cutCount: number;
  /** The last one to three players win. */
  maxWinners: number;
  feeRate: number;
  /** Wall-clock milliseconds per round. */
  tickMs: number;
}

export interface RoomInit {
  id: string;
  scenario: PublicScenarioSummary;
  token: PublicTokenSummary;
  playback: ReplayPlayback;
  limits: RoomLimits;
  /** Deterministic seed for storm triggers. Defaults to `${id}:${scenario.id}`. */
  stormSeed?: string | number;
  /** Toggle volatility storms (default true). */
  stormsEnabled?: boolean;
  /** ISO creation time; defaults to the injected clock. */
  createdAt?: string;
  /** Injectable clock. Tests pass a counter; production passes Date.now. */
  now?: () => number;
}

/** Internal outbox entry. `player` events must only reach that player's socket. */
export type RoomEvent =
  | { audience: "room"; message: ServerMessage }
  | { audience: "player"; playerId: string; message: ServerMessage };

export type RoomFailure = { ok: false; code: ServerErrorCode; message: string };
export type RoomJoinResult = { ok: true; player: PublicPlayer } | RoomFailure;
export type RoomActionResult = { ok: true } | RoomFailure;
export type RoomOrderResult = { ok: true; fill: PortfolioFill } | { ok: false; code: string; message: string };

interface RoomPlayer {
  id: string;
  displayName: string;
  walletAddress: string | null;
  joinIndex: number;
  portfolio: Portfolio;
  alive: boolean;
  connected: boolean;
  /** Round in which the player was cut or forfeited. */
  eliminatedRound: number | null;
  /**
   * The book as it stood when the player went out. Frozen: an eliminated player
   * is a spectator, so their final mark must not drift with later prices.
   */
  finalPortfolio: PortfolioMark | null;
  /** Chronological marks recorded while active, used for peak concentration in the risk report. */
  markHistory: PortfolioMark[];
  /** Private post-game risk report built from the final/frozen portfolio. */
  riskReport: RiskReport | null;
}

function fail(code: ServerErrorCode, message: string): RoomFailure {
  return { ok: false, code, message };
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new RangeError(message);
}

export class Room {
  readonly id: string;
  readonly scenario: PublicScenarioSummary;
  readonly token: PublicTokenSummary;
  readonly limits: RoomLimits;
  readonly playback: ReplayPlayback;
  readonly createdAt: string;

  #now: () => number;
  #status: RoomStatus = "lobby";
  #players = new Map<string, RoomPlayer>();
  #hostId: string | null = null;
  #nextJoinIndex = 0;
  #round = 0;
  #roundEndsAtMs: number | null = null;
  #finishedAtMs: number | null = null;
  #cutRounds: number[] = [];
  #events: RoomEvent[] = [];
  #stormSchedule: StormSchedule;

  constructor(init: RoomInit) {
    assert(typeof init.id === "string" && init.id.length > 0, "room id must be a non-empty string");

    const limits = { ...init.limits };
    assert(Number.isInteger(limits.minPlayers), "minPlayers must be an integer");
    assert(limits.minPlayers >= MIN_ROOM_PLAYERS, `minPlayers must be at least ${MIN_ROOM_PLAYERS}`);
    assert(Number.isInteger(limits.maxPlayers), "maxPlayers must be an integer");
    assert(
      limits.maxPlayers >= limits.minPlayers && limits.maxPlayers <= MAX_ROOM_PLAYERS,
      `maxPlayers must be between minPlayers and ${MAX_ROOM_PLAYERS}`,
    );
    assert(limits.startingBankrollUsd > 0, "startingBankrollUsd must be greater than zero");
    assert(Number.isInteger(limits.cutCount) && limits.cutCount >= 1, "cutCount must be an integer >= 1");
    assert(Number.isInteger(limits.maxWinners) && limits.maxWinners >= 1, "maxWinners must be an integer >= 1");
    assert(limits.maxWinners <= limits.maxPlayers, "maxWinners must not exceed maxPlayers");
    assert(limits.feeRate >= 0 && limits.feeRate < 1, "feeRate must be within [0, 1)");
    assert(limits.tickMs > 0, "tickMs must be greater than zero");

    this.id = init.id;
    this.scenario = init.scenario;
    this.token = init.token;
    this.playback = init.playback;
    this.limits = limits;
    this.#now = init.now ?? Date.now;
    this.createdAt = init.createdAt ?? new Date(this.#now()).toISOString();
    this.#stormSchedule = buildStormSchedule({
      series: this.playback.series,
      playback: this.playback,
      totalRounds: this.totalRounds,
      seed: init.stormSeed ?? `${this.id}:${this.scenario.id}`,
      enabled: init.stormsEnabled ?? true,
    });
  }

  /* ---------------------------------------------------------------- */
  /* Read-only state                                                   */
  /* ---------------------------------------------------------------- */

  get status(): RoomStatus {
    return this.#status;
  }

  get hostId(): string | null {
    return this.#hostId;
  }

  get round(): number {
    return this.#round;
  }

  /** One round per price mark, plus the opening mark: 37 rounds for a 36-tick window. */
  get totalRounds(): number {
    return this.playback.totalTicks + 1;
  }

  /** Rounds at which a cut settles, ascending. Public; it drives the round timer. */
  get cutRounds(): readonly number[] {
    return this.#cutRounds;
  }

  get playerCount(): number {
    return this.#players.size;
  }

  get finishedAt(): string | null {
    return this.#finishedAtMs === null ? null : new Date(this.#finishedAtMs).toISOString();
  }

  hasPlayer(playerId: string): boolean {
    return this.#players.has(playerId);
  }

  player(playerId: string): PublicPlayer | undefined {
    const found = this.#players.get(playerId);
    return found === undefined ? undefined : this.#publicPlayer(found);
  }

  /** A finished room can be closed once clients have had time to read the result. */
  isExpired(nowMs: number, graceMs: number): boolean {
    if (this.#finishedAtMs === null) return false;
    return nowMs - this.#finishedAtMs > graceMs;
  }

  /* ---------------------------------------------------------------- */
  /* Membership                                                        */
  /* ---------------------------------------------------------------- */

  join(playerId: string, displayName?: string, walletAddress?: string | null): RoomJoinResult {
    if (typeof playerId !== "string" || playerId.length === 0) {
      return fail("INVALID_FIELD", "playerId is required");
    }
    if (this.#status !== "lobby") {
      return fail("ROOM_STARTED", "This room has already started; only a reconnect to an existing seat is possible.");
    }

    const existing = this.#players.get(playerId);
    if (existing !== undefined) {
      existing.connected = true;
      if (walletAddress !== undefined) existing.walletAddress = walletAddress;
      return { ok: true, player: this.#publicPlayer(existing) };
    }

    if (this.#players.size >= this.limits.maxPlayers) {
      return fail("ROOM_FULL", `This room is full (${this.limits.maxPlayers} players).`);
    }

    const joinIndex = this.#nextJoinIndex++;
    const player: RoomPlayer = {
      id: playerId,
      displayName: this.#uniqueName(displayName),
      walletAddress: walletAddress ?? null,
      joinIndex,
      portfolio: createPortfolio({
        playerId,
        joinIndex,
        startingBankrollUsd: this.limits.startingBankrollUsd,
      }),
      alive: true,
      connected: true,
      eliminatedRound: null,
      finalPortfolio: null,
      markHistory: [],
      riskReport: null,
    };

    this.#players.set(playerId, player);
    this.#hostId ??= playerId;

    this.#emitRoom({
      type: "player_joined",
      roomId: this.id,
      player: this.#publicPlayer(player),
      serverTime: this.#isoNow(),
    });
    this.#broadcastState();

    return { ok: true, player: this.#publicPlayer(player) };
  }

  /** Reattaches a dropped socket to an existing seat. */
  resume(playerId: string): boolean {
    const player = this.#players.get(playerId);
    if (player === undefined) return false;
    player.connected = true;
    return true;
  }

  setName(playerId: string, displayName: string): RoomActionResult {
    const player = this.#players.get(playerId);
    if (player === undefined) return fail("NOT_IN_ROOM", "You are not in this room.");
    const name = displayName.trim();
    if (name.length === 0) return fail("INVALID_FIELD", "displayName must not be empty");
    player.displayName = this.#uniqueName(name, playerId);
    this.#broadcastState();
    return { ok: true };
  }

  /** Associates a server-verified Solana devnet wallet with a seated player. */
  setWallet(playerId: string, walletAddress: string | null): RoomActionResult {
    const player = this.#players.get(playerId);
    if (player === undefined) return fail("NOT_IN_ROOM", "You are not in this room.");
    player.walletAddress = walletAddress;
    this.#broadcastState();
    return { ok: true };
  }

  /**
   * Socket closed. In the lobby the seat is freed; during a game the player
   * keeps their seat and their (still hidden) positions so a reconnect can
   * continue. A disconnected player is still ranked at the next cut.
   */
  disconnect(playerId: string): "removed" | "marked" | "none" {
    const player = this.#players.get(playerId);
    if (player === undefined) return "none";

    if (this.#status === "lobby") {
      this.#removePlayer(player, "disconnected");
      return "removed";
    }

    const wasConnected = player.connected;
    player.connected = false;
    if (this.#status === "running" && player.alive && wasConnected) {
      this.#emitRoom({
        type: "player_left",
        roomId: this.id,
        playerId: player.id,
        displayName: player.displayName,
        reason: "disconnected",
        serverTime: this.#isoNow(),
      });
      this.#broadcastState();
    }
    return "marked";
  }

  /**
   * Explicit leave. Mid-game this is a forfeit: the player is out of the
   * ranking, and their positions are *not* revealed, because there is no cut to
   * reveal them at and a forfeit must not become a way to leak a book.
   */
  leave(playerId: string): RoomActionResult {
    const player = this.#players.get(playerId);
    if (player === undefined) return fail("NOT_IN_ROOM", "You are not in this room.");

    if (this.#status === "lobby" || this.#status === "finished") {
      this.#removePlayer(player, "left");
      return { ok: true };
    }

    player.alive = false;
    player.connected = false;
    player.eliminatedRound = this.#round;
    const activeRound = Math.max(1, this.#round);
    const forfeitMark = this.#markedPortfolio(
      player,
      this.#markFromTick(this.#playbackTick(activeRound), activeRound),
    );
    player.finalPortfolio = forfeitMark;
    player.riskReport = this.#buildPlayerRiskReport(player, forfeitMark, {
      status: "forfeited",
      roundsPlayed: this.#round,
      eliminatedRound: this.#round,
    });
    this.#emitRoom({
      type: "player_left",
      roomId: this.id,
      playerId: player.id,
      displayName: player.displayName,
      reason: "forfeited",
      serverTime: this.#isoNow(),
    });
    this.#broadcastState();
    this.#finishIfTooFewPlayers();
    return { ok: true };
  }

  /* ---------------------------------------------------------------- */
  /* Game flow                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * Starts the replay. Host only, lobby only, and enough players to be a game.
   * Round 1 shows the window's opening price; each tick advances one round.
   */
  start(requestingPlayerId: string): RoomActionResult {
    if (this.#status !== "lobby") {
      return fail("ROOM_STARTED", "This room has already started.");
    }
    if (requestingPlayerId !== this.#hostId) {
      return fail("NOT_HOST", "Only the host can start the game.");
    }
    const alive = this.#alivePlayers();
    if (alive.length < this.limits.minPlayers) {
      return fail(
        "NOT_ENOUGH_PLAYERS",
        `Need at least ${this.limits.minPlayers} players to start; ${alive.length} joined.`,
      );
    }

    this.#status = "running";
    this.#round = 1;
    this.#roundEndsAtMs = this.#now() + this.limits.tickMs;
    this.#cutRounds = this.#computeCutRounds(alive.length);

    this.#broadcastState();
    this.#publishRound();

    if (alive.length <= this.limits.maxWinners) this.#finish();
    return { ok: true };
  }

  /**
   * Advances exactly one round. Called on an interval by the server; never
   * catches up, so a stalled process runs late rather than skipping a round.
   *
   * The round that just ended is settled first, at the price players could
   * actually trade at during it (`at(round - 1)`), so a cut can never be decided
   * by a price nobody saw. Settling the round is also what can end the game.
   */
  tick(): void {
    if (this.#status !== "running") return;

    const closingRound = this.#round;
    const closingTick = this.#playbackTick(closingRound);
    const closingMark = this.#markFromTick(closingTick, closingRound);
    const isFinalRound = closingRound >= this.totalRounds;

    if (isFinalRound || this.#cutRounds.includes(closingRound)) {
      const finished = this.#settleCut(closingRound, closingMark, isFinalRound);
      if (finished) return;
    }

    if (isFinalRound) {
      // The window is over and, after the final cut, the game is too.
      this.#finish();
      return;
    }

    this.#round = closingRound + 1;
    this.#roundEndsAtMs = this.#now() + this.limits.tickMs;
    this.#publishRound();
  }

  /**
   * Prices one paper order against the current round's mark.
   *
   * The receipt and the updated portfolio go to the ordering player only. The
   * room publishes nothing about the trade, so a fill can never leak a position
   * to the other players before the cut.
   */
  placeOrder(input: {
    playerId: string;
    mint: string;
    side: TradeSide;
    sizeUsd: number;
    clientOrderId?: string | null;
  }): RoomOrderResult {
    const { playerId, mint, side, sizeUsd } = input;
    const clientOrderId = input.clientOrderId ?? null;

    const player = this.#players.get(playerId);
    if (player === undefined) return { ok: false, code: "NOT_IN_ROOM", message: "You are not in this room." };
    if (this.#status !== "running") {
      return { ok: false, code: "GAME_NOT_RUNNING", message: "The game is not running." };
    }
    if (!player.alive) {
      return { ok: false, code: "ELIMINATED", message: "You were eliminated, so you can no longer trade." };
    }
    if (mint !== this.token.mint) {
      return {
        ok: false,
        code: "UNKNOWN_TOKEN",
        message: `This room only trades ${this.token.symbol}.`,
      };
    }

    const tick = this.#playbackTick(this.#round);
    const mark = this.#markFromTick(tick, this.#round);
    const result = applyFill(player.portfolio, {
      mint,
      side,
      sizeUsd,
      mark,
      feeRate: this.limits.feeRate,
      // A replay fill is stamped with the historical moment of its price, not
      // with the wall clock, so the receipt is verifiable against the scenario.
      timestamp: tick.scenarioTime,
    });

    if (!result.ok) {
      const rejection = result.rejection;
      this.#emitTo(playerId, {
        type: "order_rejected",
        roomId: this.id,
        round: this.#round,
        clientOrderId,
        code: rejection.code,
        message: rejection.message,
        serverTime: this.#isoNow(),
      });
      return { ok: false, code: rejection.code, message: rejection.message };
    }

    player.portfolio = result.portfolio;
    this.#emitTo(playerId, {
      type: "order_ack",
      roomId: this.id,
      round: this.#round,
      clientOrderId,
      fill: result.fill,
      serverTime: this.#isoNow(),
    });
    this.#emitPortfolio(player, this.#round, mark);
    return { ok: true, fill: result.fill };
  }

  /* ---------------------------------------------------------------- */
  /* Views and outbox                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * The public room state, plus the viewer's own seat. The `you` block is the
   * only place a portfolio can appear in a snapshot, and it is only ever built
   * for the player asking for it.
   */
  snapshot(viewerId?: string): PublicRoomState {
    const viewer = viewerId === undefined ? undefined : this.#players.get(viewerId);
    const base: PublicRoomState = {
      id: this.id,
      mode: "replay",
      status: this.#status,
      hostId: this.#hostId,
      createdAt: this.createdAt,
      players: [...this.#players.values()]
        .sort((a, b) => a.joinIndex - b.joinIndex)
        .map((player) => this.#publicPlayer(player)),
      minPlayers: this.limits.minPlayers,
      maxPlayers: this.limits.maxPlayers,
      totalRounds: this.totalRounds,
      startingBankrollUsd: this.limits.startingBankrollUsd,
      feeRate: this.limits.feeRate,
      cutCount: this.limits.cutCount,
      maxWinners: this.limits.maxWinners,
      cutRounds: [...this.#cutRounds],
      tickMs: this.limits.tickMs,
      stormSeed: this.#stormSchedule.seed,
      stormsTriggered: this.#stormSchedule.windows
        .filter((window) => window.triggerRound <= this.#round)
        .map((window) => ({ ...window })),
      scenario: this.scenario,
      token: this.token,
      attribution: this.scenario.attribution,
      round: this.#roundState(),
    };
    if (viewer === undefined) return base;
    return { ...base, you: this.#privateSeat(viewer) };
  }

  summary(): PublicRoomSummary {
    return {
      id: this.id,
      mode: "replay",
      status: this.#status,
      scenarioId: this.scenario.id,
      scenarioLabel: this.scenario.label,
      symbol: this.scenario.symbol,
      playerCount: this.#players.size,
      minPlayers: this.limits.minPlayers,
      maxPlayers: this.limits.maxPlayers,
      hostId: this.#hostId,
      round: this.#round,
      totalRounds: this.totalRounds,
      createdAt: this.createdAt,
    };
  }

  drainEvents(): RoomEvent[] {
    const events = this.#events;
    this.#events = [];
    return events;
  }

  /* ---------------------------------------------------------------- */
  /* Internals                                                         */
  /* ---------------------------------------------------------------- */

  #playbackTick(round: number): ReplayTick {
    // Round 1 is the window's opening mark; round N is tick N - 1.
    return this.playback.at(round - 1);
  }

  #stormAt(round: number, tick: ReplayTick): StormRoundEvaluation {
    return evaluateStormRound(this.#stormSchedule, round, tick.candleIndex);
  }

  #markFromTick(tick: ReplayTick, round: number): TokenMark {
    const { storm } = this.#stormAt(round, tick);
    return {
      mint: this.token.mint,
      midPrice: tick.priceUsd,
      liquidityUsd: this.token.liquidityUsd * storm.liquidityMultiplier,
      source: REPLAY_PRICE_SOURCE,
      timestamp: tick.scenarioTime,
    };
  }

  #publicMark(tick: ReplayTick, round: number): PublicPriceMark {
    const { volatility, storm } = this.#stormAt(round, tick);
    return {
      mint: this.token.mint,
      priceUsd: tick.priceUsd,
      scenarioTime: tick.scenarioTime,
      candleTimestamp: tick.candleTimestamp,
      markAgeMs: tick.markAgeMs,
      holding: tick.holding,
      baseLiquidityUsd: this.token.liquidityUsd,
      liquidityUsd: this.token.liquidityUsd * storm.liquidityMultiplier,
      realizedVolatilityPct: volatility?.dailyVolatilityPct ?? null,
      volatilitySampleCount: volatility?.sampleCount ?? 0,
      storm,
      source: REPLAY_PRICE_SOURCE,
    };
  }

  /**
   * Spaces the cuts evenly across the window so the game ends at the window's
   * last round with `maxWinners` players still standing. With 8 players, 3
   * winners and 37 rounds that is five cuts, at rounds 7, 15, 22, 30 and 37.
   */
  #computeCutRounds(playerCount: number): number[] {
    const total = this.totalRounds;
    const cutsNeeded = Math.max(
      0,
      Math.ceil((playerCount - this.limits.maxWinners) / this.limits.cutCount),
    );
    const rounds: number[] = [];
    for (let index = 1; index <= cutsNeeded; index += 1) {
      const round = Math.min(total, Math.max(1, Math.round((index * total) / cutsNeeded)));
      if (!rounds.includes(round)) rounds.push(round);
    }
    return rounds;
  }

  #publishRound(): void {
    const tick = this.#playbackTick(this.#round);
    const mark = this.#markFromTick(tick, this.#round);
    const roundEndsAt = new Date(this.#roundEndsAtMs ?? this.#now() + this.limits.tickMs).toISOString();

    this.#emitRoom({
      type: "round_started",
      roomId: this.id,
      round: this.#round,
      totalRounds: this.totalRounds,
      roundEndsAt,
      nextCutRound: this.#nextCutRound(),
      mark: this.#publicMark(tick, this.#round),
      serverTime: this.#isoNow(),
    });

    for (const player of this.#alivePlayers()) {
      this.#emitPortfolio(player, this.#round, mark);
    }
  }

  #nextCutRound(): number | null {
    return this.#cutRounds.find((round) => round >= this.#round) ?? null;
  }

  /**
   * Marks the field, ranks it, applies the cut and reveals only those it
   * eliminated. Returns true when that cut ended the game.
   */
  #settleCut(round: number, mark: TokenMark, isFinalRound: boolean): boolean {
    const survivors = this.#alivePlayers();
    if (survivors.length === 0) return false;

    const marks = survivors.map((player) => {
      const portfolioMark = this.#markedPortfolio(player, mark);
      player.markHistory.push(portfolioMark);
      return portfolioMark;
    });
    const standings = rankStandings(marks).map((standing) => this.#publicStanding(standing));

    // The final round trims whatever is left down to the winner count; a normal
    // cut removes `cutCount`, and `resolveCut` enforces the survivor floor.
    const requested = isFinalRound
      ? Math.max(0, standings.length - this.limits.maxWinners)
      : this.limits.cutCount;

    const outcome = resolveCut({
      standings,
      cutCount: requested,
      minSurvivors: this.limits.maxWinners,
      maxWinners: this.limits.maxWinners,
    });

    const reveal =
      outcome.eliminated.length === 0
        ? null
        : revealEliminated({ eliminated: outcome.eliminated, marks, round });

    const marksByPlayer = new Map(marks.map((mark) => [mark.playerId, mark]));
    for (const standing of outcome.eliminated) {
      const player = this.#players.get(standing.playerId);
      if (player !== undefined) {
        player.alive = false;
        player.eliminatedRound = round;
        const frozen = marksByPlayer.get(player.id) ?? null;
        player.finalPortfolio = frozen;
        if (frozen !== null) {
          player.riskReport = this.#buildPlayerRiskReport(player, frozen, {
            status: "eliminated",
            rank: standing.rank,
            sharedRank: standing.sharedRank,
            roundsPlayed: round,
            eliminatedRound: round,
          });
        }
      }
    }

    if (outcome.cutCount > 0) {
      this.#emitRoom({
        type: "cut",
        roomId: this.id,
        round,
        standings,
        revealed:
          reveal?.players.map((player) => ({
            ...player,
            displayName: this.#players.get(player.playerId)?.displayName ?? "Unknown player",
          })) ?? [],
        cut: { requested: outcome.requestedCutCount, applied: outcome.cutCount },
        gameOver: outcome.gameOver,
        serverTime: this.#isoNow(),
      });
    }

    if (outcome.gameOver) {
      this.#finish();
      return true;
    }

    // Keep every client's player list and alive flags in step with the cut.
    this.#broadcastState();
    return false;
  }

  /** Ends the game, publishing the final ranking. Survivors keep their books hidden. */
  #finish(): void {
    if (this.#status === "finished") return;

    const activeRound = Math.max(1, this.#round);
    const mark = this.#markFromTick(this.#playbackTick(activeRound), activeRound);
    const survivorMarks = this.#alivePlayers().map((player) => {
      const portfolioMark = this.#markedPortfolio(player, mark);
      player.markHistory.push(portfolioMark);
      player.finalPortfolio = portfolioMark;
      return portfolioMark;
    });
    // Rank the whole surviving field at once: ranking one portfolio at a time
    // would give every survivor rank 1.
    const ranked = rankStandings(survivorMarks).map((standing) => this.#publicStanding(standing));
    const winners = ranked.slice(0, this.limits.maxWinners);
    const rankedByPlayer = new Map(ranked.map((standing) => [standing.playerId, standing]));
    const winnerIds = new Set(winners.map((winner) => winner.playerId));

    for (const player of this.#alivePlayers()) {
      const standing = rankedByPlayer.get(player.id);
      const finalMark = player.finalPortfolio ?? this.#markedPortfolio(player, mark);
      player.riskReport = this.#buildPlayerRiskReport(player, finalMark, {
        status: winnerIds.has(player.id) ? "winner" : "survivor",
        ...(standing ? { rank: standing.rank, sharedRank: standing.sharedRank } : {}),
        roundsPlayed: this.#round,
      });
    }

    this.#status = "finished";
    this.#finishedAtMs = this.#now();
    this.#roundEndsAtMs = null;

    this.#emitRoom({
      type: "game_over",
      roomId: this.id,
      round: this.#round,
      totalRounds: this.totalRounds,
      roundsPlayed: this.#round,
      winners,
      standings: ranked,
      scenario: this.scenario,
      attribution: this.scenario.attribution,
      serverTime: this.#isoNow(),
    });

    for (const player of this.#players.values()) {
      if (player.riskReport === null) {
        const finalMark = player.finalPortfolio ?? this.#markedPortfolio(player, mark);
        player.riskReport = this.#buildPlayerRiskReport(player, finalMark, {
          status: player.alive ? "finished" : "eliminated",
          roundsPlayed: this.#round,
          eliminatedRound: player.eliminatedRound,
        });
      }
      this.#emitTo(player.id, {
        type: "risk_report",
        roomId: this.id,
        report: player.riskReport,
        serverTime: this.#isoNow(),
      });
    }

    this.#broadcastState();
  }

  #finishIfTooFewPlayers(): void {
    if (this.#status !== "running") return;
    if (this.#alivePlayers().length <= this.limits.maxWinners) this.#finish();
  }

  /** `markPortfolio` takes a book keyed by mint; a room trades exactly one mint. */
  #markedPortfolio(player: RoomPlayer, mark: TokenMark): PortfolioMark {
    return markPortfolio(player.portfolio, { [mark.mint]: mark }, { feeRate: this.limits.feeRate });
  }

  #emitPortfolio(player: RoomPlayer, round: number, mark: TokenMark): void {
    const portfolio = this.#markedPortfolio(player, mark);
    player.markHistory.push(portfolio);
    this.#emitTo(player.id, {
      type: "portfolio",
      roomId: this.id,
      round,
      portfolio,
      serverTime: this.#isoNow(),
    });
  }

  #buildPlayerRiskReport(
    player: RoomPlayer,
    finalMark: PortfolioMark,
    outcome: RiskReportOutcome,
  ): RiskReport {
    return buildRiskReport({
      portfolio: player.portfolio,
      finalMark,
      markHistory: player.markHistory,
      symbolsByMint: { [this.token.mint]: this.token.symbol },
      feeRate: this.limits.feeRate,
      outcome,
    });
  }

  #privateSeat(player: RoomPlayer): PrivateSeat {
    const activeRound = Math.max(1, this.#round);
    const mark =
      this.#status === "running" || this.#status === "finished"
        ? this.#markFromTick(this.#playbackTick(activeRound), activeRound)
        : null;
    const portfolio = !player.alive
      ? player.finalPortfolio
      : mark === null
        ? null
        : this.#markedPortfolio(player, mark);
    return {
      playerId: player.id,
      alive: player.alive,
      connected: player.connected,
      cashUsd: player.portfolio.cashUsd,
      fillCount: player.portfolio.fills.length,
      wallet: player.walletAddress,
      portfolio,
      riskReport: player.riskReport,
    };
  }

  #roundState(): PublicRoomState["round"] {
    if (this.#status === "lobby" || this.#roundEndsAtMs === null) return null;
    const activeRound = Math.max(1, this.#round);
    const tick = this.#playbackTick(activeRound);
    return {
      round: this.#round,
      totalRounds: this.totalRounds,
      roundEndsAt: new Date(this.#roundEndsAtMs).toISOString(),
      nextCutRound: this.#status === "running" ? this.#nextCutRound() : null,
      progress: Math.min(1, Math.max(0, (this.#round - 1) / Math.max(1, this.playback.totalTicks))),
      scenarioTime: tick.scenarioTime,
      mark: this.#publicMark(tick, activeRound),
    };
  }

  #publicPlayer(player: RoomPlayer): PublicPlayer {
    return {
      id: player.id,
      displayName: player.displayName,
      joinIndex: player.joinIndex,
      alive: player.alive,
      connected: player.connected,
      isHost: player.id === this.#hostId,
      wallet: player.walletAddress,
    };
  }

  #publicStanding(standing: Standing): PublicStanding {
    const player = this.#players.get(standing.playerId);
    return { ...standing, displayName: player?.displayName ?? "Unknown player" };
  }

  #alivePlayers(): RoomPlayer[] {
    return [...this.#players.values()]
      .filter((player) => player.alive)
      .sort((a, b) => a.joinIndex - b.joinIndex);
  }

  #removePlayer(player: RoomPlayer, reason: "left" | "disconnected"): void {
    this.#players.delete(player.id);
    player.alive = false;
    player.connected = false;

    this.#emitRoom({
      type: "player_left",
      roomId: this.id,
      playerId: player.id,
      displayName: player.displayName,
      reason,
      serverTime: this.#isoNow(),
    });

    if (this.#hostId === player.id) {
      const next = [...this.#players.values()].sort((a, b) => a.joinIndex - b.joinIndex)[0];
      this.#hostId = next?.id ?? null;
    }
    this.#broadcastState();
  }

  /** Keeps display names unique inside a room without rejecting the join. */
  #uniqueName(desired: string | undefined, ownPlayerId?: string): string {
    const fallback = `Player ${this.#nextJoinIndex + 1}`;
    const base = (desired ?? fallback).trim().slice(0, 24) || fallback;
    const taken = new Set(
      [...this.#players.values()]
        .filter((player) => player.id !== ownPlayerId)
        .map((player) => player.displayName.toLowerCase()),
    );
    if (!taken.has(base.toLowerCase())) return base;
    for (let suffix = 2; suffix < 100; suffix += 1) {
      const candidate = `${base} ${suffix}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `${base} ${this.#nextJoinIndex}`;
  }

  #broadcastState(): void {
    for (const player of this.#players.values()) {
      this.#emitTo(player.id, {
        type: "room_state",
        room: this.snapshot(player.id),
        serverTime: this.#isoNow(),
      });
    }
  }

  #emitRoom(message: ServerMessage): void {
    this.#events.push({ audience: "room", message });
  }

  #emitTo(playerId: string, message: ServerMessage): void {
    this.#events.push({ audience: "player", playerId, message });
  }

  #isoNow(): string {
    return new Date(this.#now()).toISOString();
  }
}
