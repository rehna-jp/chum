/**
 * Headless bot player.
 *
 * The bot speaks the same protocol as the web client and only ever sees what a
 * browser would see: public marks, public standings and its own private
 * portfolio. It is the end-to-end test for a full game with no UI, and a way to
 * sanity-check the fill engine's numbers against a moving replay price.
 *
 * Trading is deterministic: each bot has a fixed seed and a fixed strategy, so
 * the same server + scenario + bot roster produces the same trades.
 */

import { EventEmitter } from "node:events";
import { createRng, type SeededRng } from "@chum/core";
import {
  decodeServerMessage,
  type ClientMessage,
  type CutMessage,
  type GameOverMessage,
  type PortfolioMark,
  type PublicPriceMark,
  type PublicRoomState,
  type PublicScenarioSummary,
  type ServerMessage,
  type TradeSide,
  type WelcomeMessage,
} from "@chum/protocol";
import WebSocket from "ws";

export type BotStrategy = "momentum" | "dip" | "holder" | "trader";

export const BOT_STRATEGIES: readonly BotStrategy[] = ["momentum", "dip", "holder", "trader"];

export interface BotOptions {
  url: string;
  name: string;
  strategy?: BotStrategy;
  /** Seeds the strategy's randomness so a run is reproducible. */
  seed?: number;
  /** Log room-wide events (joins, cuts, game over). One bot per run should. */
  observe?: boolean;
  verbose?: boolean;
  log?: (line: string) => void;
  connectTimeoutMs?: number;
}

export interface BotTrade {
  round: number;
  side: TradeSide;
  sizeUsd: number;
  units: number;
  effectivePrice: number;
  midPrice: number;
  slippagePct: number;
  slippageUsd: number;
  feeUsd: number;
}

const isOpen = (socket: WebSocket | null): socket is WebSocket =>
  socket !== null && socket.readyState === WebSocket.OPEN;

const usd = (value: number, digits = 2): string =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

const price = (value: number): string => {
  if (value >= 1) return `$${value.toFixed(4)}`;
  if (value >= 0.01) return `$${value.toFixed(5)}`;
  return `$${value.toPrecision(4)}`;
};

export class Bot extends EventEmitter {
  readonly name: string;
  readonly strategy: BotStrategy;
  readonly #options: BotOptions;
  readonly #rng: SeededRng;
  readonly #log: (line: string) => void;

  #socket: WebSocket | null = null;
  #playerId: string | null = null;
  #sessionToken: string | null = null;

  scenarios: PublicScenarioSummary[] = [];
  live: WelcomeMessage["live"] = undefined;
  room: PublicRoomState | null = null;
  portfolio: PortfolioMark | null = null;
  mark: PublicPriceMark | null = null;
  gameOver: GameOverMessage | null = null;
  trades: BotTrade[] = [];
  round = 0;
  alive = true;
  /** Set when this bot's own score is below the cut line. */
  eliminatedRound: number | null = null;
  /** Equity the cut marked this bot at; must equal its final report. */
  eliminatedEquityUsd: number | null = null;

  #cash = 0;
  #lastPrice: number | null = null;

  /**
   * Personality, drawn once from the seed. Two bots on the same strategy should
   * not place identical orders: a leaderboard of exact ties reads like a bug,
   * and in a real room every player sizes differently.
   */
  readonly #aggression: number;
  readonly #entryWindow: number;
  readonly #dipThreshold: number;

  constructor(options: BotOptions) {
    super();
    this.#options = options;
    this.name = options.name;
    this.strategy = options.strategy ?? "momentum";
    this.#rng = createRng(`bot:${options.seed ?? 1}`);
    this.#log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

    // 0.75x to 1.25x the strategy's nominal size, plus a slightly different
    // entry window and dip trigger. Drawn before any trading, so a replay of
    // the same seed is identical.
    this.#aggression = 0.75 + this.#rng.nextFloat(0, 1) * 0.5;
    this.#entryWindow = 7 + Math.floor(this.#rng.nextFloat(0, 1) * 7);
    this.#dipThreshold = 0.975 + this.#rng.nextFloat(0, 1) * 0.015;
  }

  get connected(): boolean {
    return isOpen(this.#socket);
  }

  get roomId(): string | null {
    return this.room?.id ?? null;
  }

  get cashUsd(): number {
    return this.portfolio?.cashUsd ?? this.#cash;
  }

  get equityUsd(): number {
    return this.portfolio?.equityUsd ?? this.#cash;
  }

  get pnlPct(): number {
    return this.portfolio?.pnlPct ?? 0;
  }

  async connect(): Promise<WelcomeMessage> {
    const url = this.#options.url;
    return new Promise<WelcomeMessage>((resolve, reject) => {
      const socket = new WebSocket(url);
      this.#socket = socket;

      const timer = setTimeout(() => {
        socket.terminate();
        reject(new Error(`${this.name}: timed out connecting to ${url}`));
      }, this.#options.connectTimeoutMs ?? 5_000);
      timer.unref();

      socket.on("message", (data) => {
        const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
        const message = decodeServerMessage(text);
        if (message === null) {
          this.#say(`received an unparseable frame (${text.slice(0, 60)})`);
          return;
        }
        if (message.type === "welcome") {
          clearTimeout(timer);
          this.#playerId = message.playerId;
          this.#sessionToken = message.sessionToken;
          this.scenarios = message.scenarios;
          this.live = message.live;
          resolve(message);
        }
        this.#onMessage(message);
      });

      socket.on("error", (error) => {
        clearTimeout(timer);
        reject(new Error(`${this.name}: ${error.message}`));
      });
      socket.on("close", () => {
        this.emit("closed");
      });
    });
  }

  createRoom(scenarioId: string, maxPlayers?: number): void {
    this.send({
      type: "create_room",
      scenarioId,
      displayName: this.name,
      ...(maxPlayers === undefined ? {} : { maxPlayers }),
    });
  }

  createLiveRoom(mint: string, maxPlayers?: number): void {
    this.send({
      type: "create_room",
      mode: "live",
      mint,
      displayName: this.name,
      ...(maxPlayers === undefined ? {} : { maxPlayers }),
    });
  }

  joinRoom(roomId: string): void {
    this.send({ type: "join_room", roomId, displayName: this.name });
  }

  startGame(): void {
    this.send({ type: "start_game" });
  }

  placeOrder(side: TradeSide, sizeUsd: number, clientOrderId?: string): void {
    const mint = this.room?.token.mint;
    if (mint === undefined) return;
    this.send({
      type: "place_order",
      mint,
      side,
      sizeUsd: Math.round(sizeUsd * 100) / 100,
      ...(clientOrderId === undefined ? {} : { clientOrderId }),
    });
  }

  send(message: ClientMessage): void {
    if (!isOpen(this.#socket)) return;
    this.#socket.send(JSON.stringify(message));
  }

  async close(): Promise<void> {
    const socket = this.#socket;
    if (socket === null) return;
    if (socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        socket.terminate();
        resolve();
      }, 1_000);
      timer.unref();
      socket.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.close(1000, "bot finished");
    });
  }

  /* ---------------------------------------------------------------- */

  #onMessage(message: ServerMessage): void {
    switch (message.type) {
      case "room_state": {
        const previous = this.room;
        this.room = message.room;
        const seat = message.room.you;
        if (seat !== undefined) {
          this.alive = seat.alive;
          if (seat.portfolio !== null) this.portfolio = seat.portfolio;
          else if (this.portfolio === null) this.#cash = message.room.startingBankrollUsd;
        }
        if (message.room.you === undefined) this.#say("joined as a spectator? no seat in room_state");
        if (previous === null && message.room.status === "lobby") {
          this.#say(`joined room ${message.room.id} (${message.room.scenario.symbol}) as ${this.name}`);
        }
        this.emit("room", message.room);
        return;
      }

      case "round_started": {
        this.round = message.round;
        this.mark = message.mark;
        if (!this.alive || message.mark.priceUsd === null) return;
        const decision = this.#decide(message.round, message.mark.priceUsd, message.nextCutRound);
        this.#lastPrice = message.mark.priceUsd;
        for (const order of decision) this.placeOrder(order.side, order.sizeUsd);
        return;
      }

      case "live_mark": {
        this.mark = message.mark;
        return;
      }

      case "portfolio": {
        this.portfolio = message.portfolio;
        this.#cash = message.portfolio.cashUsd;
        this.emit("portfolio", message.portfolio);
        return;
      }

      case "order_ack": {
        const fill = message.fill;
        const trade: BotTrade = {
          round: message.round,
          side: fill.side,
          sizeUsd: fill.sizeUsd,
          units: fill.units,
          effectivePrice: fill.effectivePrice,
          midPrice: fill.midPrice,
          slippagePct: fill.slippagePct,
          slippageUsd: fill.slippageUsd,
          feeUsd: fill.feeUsd,
        };
        this.trades.push(trade);
        this.#say(
          `r${String(trade.round).padStart(2, "0")} ${trade.side.padEnd(4)} ${usd(trade.sizeUsd).padStart(10)} ` +
            `→ ${trade.units.toLocaleString("en-US", { maximumFractionDigits: 2 }).padStart(12)} @ ${price(trade.effectivePrice)} ` +
            `(mid ${price(trade.midPrice)}, slip ${trade.slippagePct.toFixed(2)}%, fee ${usd(trade.feeUsd)})`,
        );
        this.emit("trade", trade);
        return;
      }

      case "order_rejected": {
        if (this.#options.verbose === true) {
          this.#say(`r${String(message.round).padStart(2, "0")} order rejected: ${message.code} — ${message.message}`);
        }
        return;
      }

      case "cut": {
        this.#onCut(message);
        return;
      }

      case "game_over": {
        this.gameOver = message;
        if (this.#options.observe === true) {
          const winners = message.winners.map((standing) => `${standing.displayName} (${standing.pnlPct.toFixed(1)}%)`);
          this.#say(`GAME OVER after ${message.roundsPlayed}/${message.totalRounds} rounds. Winners: ${winners.join(", ") || "none"}`);
        }
        this.emit("gameOver", message);
        return;
      }

      case "player_joined": {
        if (this.#options.observe === true) {
          this.#say(`${message.player.displayName} joined (${this.room?.players.length ?? "?"} seated)`);
        }
        return;
      }

      case "player_left": {
        if (this.#options.observe === true) {
          this.#say(`${message.displayName} left (${message.reason})`);
        }
        return;
      }

      case "error": {
        this.#say(`server error ${message.code}: ${message.message}`);
        this.emit("serverError", message);
        return;
      }

      case "welcome":
      case "room_list":
      case "pong":
        return;

      default:
        return;
    }
  }

  #onCut(message: CutMessage): void {
    const own = message.revealed.find((player) => player.playerId === this.#playerId);
    if (own !== undefined) {
      this.alive = false;
      this.eliminatedRound = message.round;
      this.eliminatedEquityUsd = own.equityUsd;
    }
    if (this.#options.observe !== true) return;

    const names = message.revealed.map(
      (player) => `${player.displayName} #${player.rank} (${player.pnlPct.toFixed(1)}%)`,
    );
    const leader = message.standings[0];
    this.#say(
      `cut r${String(message.round).padStart(2, "0")}: ` +
        (names.length === 0 ? "no one eliminated" : `out ${names.join(", ")}`) +
        (leader === undefined ? "" : ` · leader ${leader.displayName} ${leader.pnlPct.toFixed(1)}%`),
    );
  }

  /**
   * One round's orders. Every strategy opens a position early, varies when it
   * adds, and de-risks on the round that settles a cut (the `nextCutRound`
   * the server publishes for the round timer).
   */
  #decide(
    round: number,
    priceUsd: number,
    nextCutRound: number | null,
  ): Array<{ side: TradeSide; sizeUsd: number }> {
    const beforeCut = nextCutRound === round;
    const last = this.#lastPrice;
    const rising = last !== null && priceUsd >= last;
    const hasPosition = (this.portfolio?.positions.length ?? 0) > 0;
    const orders: Array<{ side: TradeSide; sizeUsd: number }> = [];

    if (round === 1) {
      orders.push({ side: "buy", sizeUsd: this.#sizeFor(0.4) });
      return orders;
    }

    switch (this.strategy) {
      case "holder": {
        // Buys in, then never sells. Marked at exit value, this usually loses.
        if (round <= 3 && this.#cash > 1) orders.push({ side: "buy", sizeUsd: this.#sizeFor(0.3) });
        break;
      }
      case "momentum": {
        if (beforeCut && hasPosition) orders.push({ side: "sell", sizeUsd: this.#sellSize() });
        else if (rising && round <= this.#entryWindow) {
          orders.push({ side: "buy", sizeUsd: this.#sizeFor(0.25) });
        }
        break;
      }
      case "dip": {
        if (beforeCut && hasPosition) orders.push({ side: "sell", sizeUsd: this.#sellSize() });
        else if (last !== null && priceUsd < last * this.#dipThreshold) {
          orders.push({ side: "buy", sizeUsd: this.#sizeFor(0.3) });
        }
        break;
      }
      case "trader": {
        if (beforeCut && hasPosition) {
          orders.push({ side: "sell", sizeUsd: this.#sellSize() });
        } else if (this.#cash > 10) {
          orders.push({ side: "buy", sizeUsd: this.#sizeFor(0.15 + this.#rng.nextFloat(0, 1) * 0.15) });
        }
        break;
      }
      default:
        break;
    }

    return orders.filter((order) => order.sizeUsd > 1);
  }

  /** Keeps every order under the 5% pool cap (including storm-reduced liquidity). */
  #sizeFor(fraction: number): number {
    const liquidity = this.mark?.liquidityUsd ?? this.room?.token.liquidityUsd ?? 0;
    const cap = liquidity * 0.04;
    const wanted = this.#cash * fraction * this.#aggression;
    return Math.max(0, Math.min(wanted, cap));
  }

  #sellSize(): number {
    const mint = this.room?.token.mint;
    if (mint === undefined) return 0;
    const position = this.portfolio?.positions.find((candidate) => candidate.mint === mint);
    if (position === undefined || position.units <= 0 || position.midPrice === null) return 0;
    // 0.999 so floating-point rounding cannot ask for more units than are held.
    return position.units * position.midPrice * 0.999;
  }

  #say(line: string): void {
    this.#log(`[${this.name}] ${line}`);
  }
}
