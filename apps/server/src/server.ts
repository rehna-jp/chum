/**
 * WebSocket game server.
 *
 * One process, one port: `GET /health` for monitoring, everything else over
 * WebSocket. The server owns routing and timers; all game rules live in `Room`
 * (and, below that, the pure `@chum/core` functions).
 *
 * Routing rules that keep hidden positions hidden:
 * - `audience: "room"` events are broadcast to every socket seated in the room.
 * - `audience: "player"` events go to exactly one socket, and are dropped if
 *   that socket is no longer seated in the room the message belongs to.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
  DEFAULT_FEE_RATE,
  PROJECT_NAME,
  PROJECT_TAGLINE,
  type StandingsReceiptInput,
} from "@chum/core";
import {
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SOLANA_CLUSTER,
  parseClientMessageJson,
  type CreateRoomMessage,
  type PublicLiveFeedInfo,
  type ServerErrorCode,
  type ServerMessage,
} from "@chum/protocol";
import type { LivePriceFeed } from "@chum/data";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { LiveMarketCatalog, buildLiveFeedInfo } from "./live.js";
import { Room, type RoomLimits } from "./room.js";
import { unavailableMemoReceipt, type StandingsReceiptWriter } from "./receipt.js";
import { ScenarioCatalog } from "./scenarios.js";
import { verifyWalletAuthSignature } from "./wallet-auth.js";

export interface GameServerOptions {
  port?: number;
  host?: string;
  minPlayers?: number;
  maxPlayers?: number;
  startingBankrollUsd?: number;
  cutCount?: number;
  maxWinners?: number;
  feeRate?: number;
  /** Wall-clock milliseconds per round. Spec 6.3: 5-10s in Replay. */
  tickMs?: number;
  /** Wall-clock milliseconds per round in Live mode. Spec 6.3: 90s configurable. */
  liveTickMs?: number;
  /** Total rounds in a Live mode room. */
  liveRounds?: number;
  /** Market time per real millisecond. 480x = 40 market minutes per 5s round. */
  speed?: number;
  maxRooms?: number;
  /** How long a finished room stays readable before it is dropped. */
  finishedRoomTtlMs?: number;
  heartbeatMs?: number;
  catalog?: ScenarioCatalog;
  liveCatalog?: LiveMarketCatalog;
  /** Live price poller; omitted/null keeps Live mode disabled with an honest error state. */
  liveFeed?: LivePriceFeed | null;
  liveUnavailableReason?: string | null;
  /**
   * Writes the devnet Memo receipt at game end. Omitted/null keeps the feature
   * off (tests, and servers without a devnet signer) and reports `unavailable`.
   */
  receiptWriter?: StandingsReceiptWriter | null;
  log?: (line: string) => void;
  now?: () => number;
}

interface ResolvedOptions extends Required<Omit<GameServerOptions, "catalog" | "liveCatalog" | "now">> {
  catalog: ScenarioCatalog;
  liveCatalog: LiveMarketCatalog;
  now: () => number;
}

interface Connection {
  socket: WebSocket;
  /** Connection identity, adopted from the seat on a resume. */
  playerId: string;
  sessionToken: string;
  /** Single-use challenge nonce for `auth_wallet`. */
  authNonce: string;
  /** Verified Solana devnet wallet public key (base58), or null before sign-in. */
  walletAddress: string | null;
  roomId: string | null;
  isAlive: boolean;
  remoteAddress: string | null;
}

const DEFAULTS = {
  port: 8787,
  host: "127.0.0.1",
  minPlayers: 4,
  maxPlayers: 16,
  startingBankrollUsd: 10_000,
  cutCount: 1,
  maxWinners: 3,
  feeRate: DEFAULT_FEE_RATE,
  tickMs: 5_000,
  liveTickMs: 90_000,
  liveRounds: 12,
  speed: 480,
  maxRooms: 32,
  finishedRoomTtlMs: 10 * 60_000,
  heartbeatMs: 30_000,
} as const;

const WS_CLOSE_REPLACED = 4001;

function toText(data: RawData): string {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

function nowIso(now: () => number): string {
  return new Date(now()).toISOString();
}

export class GameServer {
  readonly catalog: ScenarioCatalog;
  readonly liveCatalog: LiveMarketCatalog;
  readonly #options: ResolvedOptions;
  readonly #http: HttpServer;
  readonly #wss: WebSocketServer;
  readonly #rooms = new Map<string, Room>();
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #cleanupTimers = new Map<string, NodeJS.Timeout>();
  readonly #connections = new Map<string, Connection>();
  readonly #roomSockets = new Map<string, Set<string>>();
  readonly #sessionTokens = new Map<string, string>();
  readonly #playerWallets = new Map<string, string>();
  readonly #receiptWrites = new Set<string>();
  readonly #liveFeed: LivePriceFeed | null;
  readonly #liveUnavailableReason: string | null;
  readonly #unsubscribeLive: (() => void) | null;
  readonly #startedAtMs: number;

  #lastLiveKey = "";
  #heartbeat: NodeJS.Timeout | null = null;
  #listening = false;

  constructor(options: GameServerOptions = {}) {
    const liveCatalog = options.liveCatalog ?? LiveMarketCatalog.load();
    const liveFeed = options.liveFeed ?? null;
    const liveUnavailableReason =
      options.liveUnavailableReason ??
      (liveFeed === null
        ? "Live mode is not enabled on this server (no live Coingecko price feed configured). Replay mode remains available offline."
        : liveCatalog.error);

    this.#options = {
      port: options.port ?? DEFAULTS.port,
      host: options.host ?? DEFAULTS.host,
      minPlayers: options.minPlayers ?? DEFAULTS.minPlayers,
      maxPlayers: options.maxPlayers ?? DEFAULTS.maxPlayers,
      startingBankrollUsd: options.startingBankrollUsd ?? DEFAULTS.startingBankrollUsd,
      cutCount: options.cutCount ?? DEFAULTS.cutCount,
      maxWinners: options.maxWinners ?? DEFAULTS.maxWinners,
      feeRate: options.feeRate ?? DEFAULTS.feeRate,
      tickMs: options.tickMs ?? DEFAULTS.tickMs,
      liveTickMs: options.liveTickMs ?? DEFAULTS.liveTickMs,
      liveRounds: options.liveRounds ?? DEFAULTS.liveRounds,
      speed: options.speed ?? DEFAULTS.speed,
      maxRooms: options.maxRooms ?? DEFAULTS.maxRooms,
      finishedRoomTtlMs: options.finishedRoomTtlMs ?? DEFAULTS.finishedRoomTtlMs,
      heartbeatMs: options.heartbeatMs ?? DEFAULTS.heartbeatMs,
      liveCatalog,
      liveFeed,
      liveUnavailableReason,
      receiptWriter: options.receiptWriter ?? null,
      catalog: options.catalog ?? ScenarioCatalog.load(),
      log: options.log ?? ((line: string) => console.log(line)),
      now: options.now ?? Date.now,
    };

    this.catalog = this.#options.catalog;
    this.liveCatalog = liveCatalog;
    this.#liveFeed = liveFeed;
    this.#liveUnavailableReason = liveUnavailableReason;
    this.#unsubscribeLive = liveFeed ? liveFeed.subscribe(() => this.notifyLivePoll()) : null;
    this.#startedAtMs = this.#options.now();

    this.#http = createServer((request, response) => this.#onHttp(request, response));
    this.#wss = new WebSocketServer({ server: this.#http, maxPayload: MAX_MESSAGE_BYTES });
    this.#wss.on("connection", (socket, request) => this.#onConnection(socket, request));
  }

  /** Current public status of Live mode and its Coingecko TWAP feed. */
  liveInfo(): PublicLiveFeedInfo {
    return buildLiveFeedInfo({
      catalog: this.liveCatalog,
      feed: this.#liveFeed,
      unavailableReason: this.#liveUnavailableReason,
    });
  }

  /** Refreshes running live rooms and notifies clients if live feed health changed. */
  notifyLivePoll(): void {
    for (const room of this.#rooms.values()) {
      if (room.mode === "live" && room.status === "running") {
        room.refreshLiveMark();
        this.#route(room);
      }
    }
    const info = this.liveInfo();
    const key = `${info.state}|${info.lastError ?? ""}|${info.consecutiveFailures}`;
    if (key !== this.#lastLiveKey) {
      this.#lastLiveKey = key;
      const message: ServerMessage = {
        type: "live_status",
        live: info,
        serverTime: nowIso(this.#options.now),
      };
      for (const connection of this.#connections.values()) {
        this.#send(connection, message);
      }
    }
  }

  /** Live options after defaults, for the banner and tests. */
  get options(): Readonly<ResolvedOptions> {
    return this.#options;
  }

  get roomCount(): number {
    return this.#rooms.size;
  }

  get connectionCount(): number {
    return this.#connections.size;
  }

  hasRoom(id: string): boolean {
    return this.#rooms.has(id);
  }

  getRoom(id: string): Room | undefined {
    return this.#rooms.get(id);
  }

  async listen(): Promise<{ port: number; url: string }> {
    if (this.#listening) throw new Error("GameServer is already listening");
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        this.#http.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        this.#http.off("error", onError);
        resolve();
      };
      this.#http.once("error", onError);
      this.#http.once("listening", onListening);
      this.#http.listen(this.#options.port, this.#options.host);
    });
    this.#listening = true;

    this.#heartbeat = setInterval(() => this.#sweepDeadSockets(), this.#options.heartbeatMs);
    this.#heartbeat.unref();

    const address = this.#http.address();
    const port = typeof address === "object" && address !== null ? address.port : this.#options.port;
    const host = this.#options.host === "0.0.0.0" || this.#options.host === "::" ? "127.0.0.1" : this.#options.host;
    return { port, url: `ws://${host}:${port}` };
  }

  async close(): Promise<void> {
    this.#unsubscribeLive?.();
    this.#liveFeed?.stop();
    if (this.#heartbeat !== null) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
    for (const timer of this.#timers.values()) clearInterval(timer);
    this.#timers.clear();
    for (const timer of this.#cleanupTimers.values()) clearTimeout(timer);
    this.#cleanupTimers.clear();

    for (const connection of this.#connections.values()) {
      connection.socket.terminate();
    }
    this.#connections.clear();
    this.#roomSockets.clear();
    this.#rooms.clear();

    await new Promise<void>((resolve) => {
      this.#wss.close(() => resolve());
    });
    if (this.#listening) {
      await new Promise<void>((resolve) => {
        this.#http.close(() => resolve());
      });
      this.#listening = false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* HTTP                                                              */
  /* ---------------------------------------------------------------- */

  #onHttp(request: IncomingMessage, response: ServerResponse): void {
    const url = request.url ?? "/";
    if (request.method === "GET" && (url === "/health" || url === "/healthz")) {
      const live = this.liveInfo();
      this.#json(response, 200, {
        ok: true,
        project: PROJECT_NAME,
        protocolVersion: PROTOCOL_VERSION,
        uptimeMs: this.#options.now() - this.#startedAtMs,
        rooms: this.#rooms.size,
        connections: this.#connections.size,
        mode: "replay",
        modes: live.enabled ? ["replay", "live"] : ["replay"],
        scenarios: this.catalog.list().map((scenario) => scenario.id),
        live: {
          enabled: live.enabled,
          state: live.state,
          reason: live.reason,
          markets: live.markets.length,
          pollMs: live.pollMs,
          twapWindowMs: live.twapWindowMs,
          twapMinSamples: live.twapMinSamples,
          lastSuccessAt: live.lastSuccessAt,
          lastError: live.lastError,
        },
        memoReceipts: {
          enabled: this.#options.receiptWriter?.enabled ?? false,
          cluster: "devnet",
          feePayer: this.#options.receiptWriter?.feePayer ?? null,
        },
        attribution: COINGECKO_ATTRIBUTION,
      });
      return;
    }
    if (request.method === "GET" && url === "/") {
      this.#json(response, 200, {
        project: PROJECT_NAME,
        tagline: PROJECT_TAGLINE,
        transport: "websocket",
        health: "/health",
        protocolVersion: PROTOCOL_VERSION,
        attribution: `${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`,
      });
      return;
    }
    this.#json(response, 404, { ok: false, error: "not found" });
  }

  #json(response: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(text),
      "access-control-allow-origin": "*",
    });
    response.end(text);
  }

  /* ---------------------------------------------------------------- */
  /* Connections                                                       */
  /* ---------------------------------------------------------------- */

  #onConnection(socket: WebSocket, request: IncomingMessage): void {
    const playerId = randomUUID();
    const sessionToken = randomBytes(24).toString("base64url");
    const authNonce = randomBytes(16).toString("hex");
    const connection: Connection = {
      socket,
      playerId,
      sessionToken,
      authNonce,
      walletAddress: null,
      roomId: null,
      isAlive: true,
      remoteAddress: request.socket.remoteAddress ?? null,
    };

    this.#connections.set(playerId, connection);
    this.#sessionTokens.set(playerId, sessionToken);

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        this.#sendError(connection, "INVALID_MESSAGE", "binary frames are not supported");
        return;
      }
      this.#onMessage(connection, toText(data));
    });
    socket.on("pong", () => {
      connection.isAlive = true;
    });
    socket.on("close", () => this.#onClose(connection));
    socket.on("error", (error) => {
      this.#options.log(`[${PROJECT_NAME}] socket error for ${connection.playerId.slice(0, 8)}: ${error.message}`);
    });

    this.#send(connection, {
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
      serverTime: nowIso(this.#options.now),
      playerId,
      sessionToken,
      authNonce,
      solanaCluster: SOLANA_CLUSTER,
      projectName: PROJECT_NAME,
      attribution: COINGECKO_ATTRIBUTION,
      scenarios: this.catalog.list(),
      live: this.liveInfo(),
      limits: {
        minPlayers: this.#options.minPlayers,
        maxPlayers: this.#options.maxPlayers,
        maxRooms: this.#options.maxRooms,
      },
    });
  }

  #sweepDeadSockets(): void {
    for (const connection of this.#connections.values()) {
      if (!connection.isAlive) {
        connection.socket.terminate();
        continue;
      }
      connection.isAlive = false;
      try {
        connection.socket.ping();
      } catch {
        connection.socket.terminate();
      }
    }
  }

  #onClose(connection: Connection): void {
    // A replaced connection (reconnect) already handed the identity over.
    if (this.#connections.get(connection.playerId) !== connection) return;
    this.#connections.delete(connection.playerId);

    if (connection.roomId === null) {
      this.#sessionTokens.delete(connection.playerId);
      this.#playerWallets.delete(connection.playerId);
      return;
    }
    const room = this.#rooms.get(connection.roomId);
    if (room === undefined) {
      this.#sessionTokens.delete(connection.playerId);
      this.#playerWallets.delete(connection.playerId);
      return;
    }

    const outcome = room.disconnect(connection.playerId);
    if (outcome === "removed") {
      this.#unbind(connection);
      this.#sessionTokens.delete(connection.playerId);
      this.#playerWallets.delete(connection.playerId);
    }
    this.#route(room);
    this.#dropRoomIfEmpty(room);
  }

  /* ---------------------------------------------------------------- */
  /* Dispatch                                                          */
  /* ---------------------------------------------------------------- */

  #onMessage(connection: Connection, text: string): void {
    const parsed = parseClientMessageJson(text);
    if (!parsed.ok) {
      this.#sendError(connection, parsed.error.code, parsed.error.message);
      return;
    }
    const message = parsed.message;

    try {
      switch (message.type) {
        case "ping":
          this.#send(connection, { type: "pong", serverTime: nowIso(this.#options.now) });
          return;

        case "list_rooms":
          this.#send(connection, {
            type: "room_list",
            rooms: [...this.#rooms.values()].map((room) => room.summary()),
            serverTime: nowIso(this.#options.now),
          });
          return;

        case "create_room":
          this.#handleCreateRoom(connection, message);
          return;

        case "join_room":
          this.#handleJoinRoom(connection, message);
          return;

        case "leave_room":
          this.#handleLeaveRoom(connection);
          return;

        case "start_game":
          this.#handleStartGame(connection);
          return;

        case "set_name": {
          const room = this.#roomOf(connection);
          if (room === undefined) {
            this.#sendError(connection, "NOT_IN_ROOM", "Join a room before setting a name.");
            return;
          }
          const result = room.setName(connection.playerId, message.displayName);
          if (!result.ok) {
            this.#sendError(connection, result.code, result.message);
            return;
          }
          this.#route(room);
          return;
        }

        case "auth_wallet":
          this.#handleAuthWallet(connection, message);
          return;

        case "clear_wallet":
          this.#handleClearWallet(connection);
          return;

        case "place_order": {
          const room = this.#roomOf(connection);
          if (room === undefined) {
            this.#sendError(connection, "NOT_IN_ROOM", "Join a room before trading.");
            return;
          }
          const result = room.placeOrder({
            playerId: connection.playerId,
            mint: message.mint,
            side: message.side,
            sizeUsd: message.sizeUsd,
            ...(message.clientOrderId === undefined ? {} : { clientOrderId: message.clientOrderId }),
          });
          this.#route(room);
          if (!result.ok && result.code === "NOT_IN_ROOM") {
            this.#sendError(connection, "NOT_IN_ROOM", result.message);
          }
          return;
        }

        default:
          this.#sendError(connection, "UNKNOWN_TYPE", "unsupported message");
          return;
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.#options.log(`[${PROJECT_NAME}] error handling ${message.type}: ${detail}`);
      this.#sendError(connection, "INTERNAL_ERROR", "The server could not handle that message.");
    }
  }

  #handleCreateRoom(connection: Connection, message: CreateRoomMessage): void {
    if (connection.roomId !== null) {
      this.#sendError(connection, "ALREADY_IN_ROOM", "Leave your current room first.");
      return;
    }
    if (this.#rooms.size >= this.#options.maxRooms) {
      this.#sendError(connection, "TOO_MANY_ROOMS", "The server is at its room limit; try again shortly.");
      return;
    }

    const mode = message.mode ?? "replay";
    const maxPlayers = Math.min(this.#options.maxPlayers, message.maxPlayers ?? this.#options.maxPlayers);
    const baseLimits = {
      minPlayers: this.#options.minPlayers,
      maxPlayers,
      startingBankrollUsd: this.#options.startingBankrollUsd,
      cutCount: this.#options.cutCount,
      // A small room must still be winnable: never ask for more winners than seats.
      maxWinners: Math.min(this.#options.maxWinners, maxPlayers),
      feeRate: this.#options.feeRate,
    };
    if (baseLimits.maxPlayers < baseLimits.minPlayers) {
      this.#sendError(
        connection,
        "INVALID_FIELD",
        `maxPlayers must be at least ${baseLimits.minPlayers} on this server.`,
      );
      return;
    }

    let room: Room;
    let labelSymbol: string;

    if (mode === "live") {
      if (this.#liveFeed === null || this.liveCatalog.size === 0) {
        this.#sendError(
          connection,
          "LIVE_UNAVAILABLE",
          this.#liveUnavailableReason ??
            this.liveCatalog.error ??
            "Live mode is unavailable on this server. Replay mode remains available offline.",
          "create_room",
        );
        return;
      }
      const mint = message.mint ?? "";
      if (!this.liveCatalog.has(mint)) {
        this.#sendError(
          connection,
          "UNKNOWN_TOKEN",
          `Unknown live market "${mint}". Known: ${this.liveCatalog.mints().join(", ")}.`,
          "create_room",
        );
        return;
      }
      const entry = this.liveCatalog.get(mint);
      const createdAt = nowIso(this.#options.now);
      const limits: RoomLimits = { ...baseLimits, tickMs: this.#options.liveTickMs };
      room = new Room({
        id: this.#allocateRoomId(),
        mode: "live",
        scenario: entry.buildScenario(createdAt),
        token: entry.token,
        liveSource: this.#liveFeed,
        totalRounds: this.#options.liveRounds,
        limits,
        createdAt,
        now: this.#options.now,
      });
      labelSymbol = `${entry.market.symbol} live`;
    } else {
      const scenarioId = message.scenarioId ?? "";
      if (!this.catalog.has(scenarioId)) {
        this.#sendError(
          connection,
          "UNKNOWN_SCENARIO",
          `Unknown scenario "${scenarioId}". Known: ${this.catalog.ids().join(", ")}.`,
          "create_room",
        );
        return;
      }

      const { entry, playback } = this.catalog.createPlayback(scenarioId, {
        tickMs: this.#options.tickMs,
        speed: this.#options.speed,
      });
      const limits: RoomLimits = { ...baseLimits, tickMs: this.#options.tickMs };
      room = new Room({
        id: this.#allocateRoomId(),
        mode: "replay",
        scenario: entry.summary,
        token: entry.token,
        playback,
        limits,
        now: this.#options.now,
      });
      labelSymbol = entry.summary.symbol;
    }

    this.#rooms.set(room.id, room);
    this.#bind(connection, room);

    const joined = room.join(connection.playerId, message.displayName, connection.walletAddress);
    if (!joined.ok) {
      this.#unbind(connection);
      this.#rooms.delete(room.id);
      this.#sendError(connection, joined.code, joined.message);
      return;
    }

    this.#syncLivePolling();
    this.#route(room);
    this.#options.log(
      `[${PROJECT_NAME}] room ${room.id} created by ${joined.player.displayName} (${labelSymbol}, ${room.totalRounds} rounds)`,
    );
  }

  #handleJoinRoom(
    connection: Connection,
    message: { roomId: string; displayName?: string; resume?: { playerId: string; sessionToken: string } },
  ): void {
    const room = this.#rooms.get(message.roomId);
    if (room === undefined) {
      this.#sendError(connection, "ROOM_NOT_FOUND", `No room "${message.roomId}".`);
      return;
    }
    if (connection.roomId !== null) {
      if (connection.roomId === room.id) {
        this.#send(connection, {
          type: "room_state",
          room: room.snapshot(connection.playerId),
          serverTime: nowIso(this.#options.now),
        });
        return;
      }
      this.#sendError(connection, "ALREADY_IN_ROOM", "Leave your current room first.");
      return;
    }

    if (message.resume !== undefined) {
      const { playerId, sessionToken } = message.resume;
      if (this.#sessionTokens.get(playerId) !== sessionToken) {
        this.#sendError(connection, "INVALID_FIELD", "That session token does not match the seat.");
        return;
      }
      if (!room.hasPlayer(playerId)) {
        this.#sendError(connection, "ROOM_NOT_FOUND", "That seat is not in this room.");
        return;
      }
      this.#adoptSeat(connection, playerId);
      room.resume(playerId);
      this.#bind(connection, room);
      this.#route(room);
      this.#send(connection, {
        type: "room_state",
        room: room.snapshot(playerId),
        serverTime: nowIso(this.#options.now),
      });
      this.#options.log(`[${PROJECT_NAME}] room ${room.id} seat ${playerId.slice(0, 8)} resumed`);
      return;
    }

    this.#bind(connection, room);
    const joined = room.join(connection.playerId, message.displayName, connection.walletAddress);
    if (!joined.ok) {
      this.#unbind(connection);
      this.#sendError(connection, joined.code, joined.message);
      return;
    }
    this.#route(room);
  }

  #handleLeaveRoom(connection: Connection): void {
    const room = this.#roomOf(connection);
    if (room === undefined) {
      this.#sendError(connection, "NOT_IN_ROOM", "You are not in a room.");
      return;
    }
    room.leave(connection.playerId);
    this.#unbind(connection);
    this.#route(room);
    this.#dropRoomIfEmpty(room);

    this.#send(connection, {
      type: "room_list",
      rooms: [...this.#rooms.values()].map((existing) => existing.summary()),
      serverTime: nowIso(this.#options.now),
    });
  }

  #handleStartGame(connection: Connection): void {
    const room = this.#roomOf(connection);
    if (room === undefined) {
      this.#sendError(connection, "NOT_IN_ROOM", "Join a room before starting it.");
      return;
    }
    const result = room.start(connection.playerId);
    if (!result.ok) {
      this.#sendError(connection, result.code, result.message);
      return;
    }
    this.#route(room);
    this.#startTimer(room);
    if (room.status !== "running") this.#onRoomFinished(room);
    this.#options.log(
      `[${PROJECT_NAME}] room ${room.id} started: ${room.playerCount} players, cuts at ${room.cutRounds.join(", ") || "the final round"}`,
    );
  }

  /* ---------------------------------------------------------------- */
  /* Room lifecycle                                                    */
  /* ---------------------------------------------------------------- */

  #startTimer(room: Room): void {
    if (this.#timers.has(room.id) || room.status !== "running") return;
    const timer = setInterval(() => {
      try {
        room.tick();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.#options.log(`[${PROJECT_NAME}] room ${room.id} tick failed: ${detail}`);
      }
      this.#route(room);
      if (room.status !== "running") this.#onRoomFinished(room);
    }, room.limits.tickMs);
    timer.unref();
    this.#timers.set(room.id, timer);
  }

  #stopTimer(roomId: string): void {
    const timer = this.#timers.get(roomId);
    if (timer === undefined) return;
    clearInterval(timer);
    this.#timers.delete(roomId);
  }

  #onRoomFinished(room: Room): void {
    this.#stopTimer(room.id);
    this.#syncLivePolling();
    this.#options.log(
      `[${PROJECT_NAME}] room ${room.id} finished after ${room.round} rounds; ${room.playerCount} seats`,
    );
    if (this.#cleanupTimers.has(room.id)) return;
    const timer = setTimeout(() => this.#deleteRoom(room.id), this.#options.finishedRoomTtlMs);
    timer.unref();
    this.#cleanupTimers.set(room.id, timer);
  }

  #deleteRoom(roomId: string): void {
    const room = this.#rooms.get(roomId);
    if (room === undefined) return;
    this.#stopTimer(roomId);
    const cleanup = this.#cleanupTimers.get(roomId);
    if (cleanup !== undefined) {
      clearTimeout(cleanup);
      this.#cleanupTimers.delete(roomId);
    }

    for (const playerId of this.#roomSockets.get(roomId) ?? []) {
      const connection = this.#connections.get(playerId);
      if (connection !== undefined) connection.roomId = null;
    }
    this.#roomSockets.delete(roomId);
    this.#rooms.delete(roomId);
    this.#receiptWrites.delete(roomId);
    this.#syncLivePolling();
  }

  #dropRoomIfEmpty(room: Room): void {
    if (room.playerCount > 0) return;
    if (room.status === "running") return;
    this.#roomSockets.delete(room.id);
    this.#rooms.delete(room.id);
    this.#stopTimer(room.id);
    this.#syncLivePolling();
  }

  /** Poll Coingecko only while at least one live room is open in lobby or running. */
  #syncLivePolling(): void {
    if (this.#liveFeed === null) return;
    const hasActiveLiveRoom = [...this.#rooms.values()].some(
      (room) => room.mode === "live" && room.status !== "finished",
    );
    if (hasActiveLiveRoom && !this.#liveFeed.running) {
      this.#liveFeed.start();
    } else if (!hasActiveLiveRoom && this.#liveFeed.running) {
      this.#liveFeed.stop();
    }
  }

  #allocateRoomId(): string {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const id = randomBytes(4).toString("hex").toUpperCase();
      if (!this.#rooms.has(id)) return id;
    }
    throw new Error("could not allocate a free room id");
  }

  /* ---------------------------------------------------------------- */
  /* Routing                                                           */
  /* ---------------------------------------------------------------- */

  #route(room: Room): void {
    for (const event of room.drainEvents()) {
      if (event.audience === "room") {
        this.#sendToRoom(room.id, event.message);
        if (event.message.type === "game_over") this.#issueMemoReceipt(room);
      } else {
        this.#sendToPlayer(event.playerId, event.message);
      }
    }
  }

  /**
   * Writes the devnet memo receipt once, after `game_over` has gone out. The
   * transaction is asynchronous, so the room gets `memo_receipt` when (and if)
   * it confirms. Without a writer the room still gets a receipt-shaped message
   * saying why nothing was written.
   */
  #issueMemoReceipt(room: Room): void {
    if (this.#receiptWrites.has(room.id)) return;
    this.#receiptWrites.add(room.id);

    const input: StandingsReceiptInput = {
      roomId: room.id,
      scenarioId: room.scenario.id,
      round: room.round,
      totalRounds: room.totalRounds,
      standings: room.finalResults,
    };
    const writer = this.#options.receiptWriter;
    const serverTime = (): string => nowIso(this.#options.now);

    if (writer === null) {
      this.#sendToRoom(room.id, {
        type: "memo_receipt",
        roomId: room.id,
        receipt: unavailableMemoReceipt(
          input,
          "Memo receipts are not configured on this server (no devnet signer).",
        ),
        serverTime: serverTime(),
      });
      return;
    }

    void writer
      .write(input)
      .then((receipt) => {
        this.#sendToRoom(room.id, { type: "memo_receipt", roomId: room.id, receipt, serverTime: serverTime() });
        if (receipt.status === "sent" && receipt.signature !== null) {
          this.#options.log(
            `[${PROJECT_NAME}] room ${room.id} memo receipt ${receipt.signature} (${receipt.cluster})`,
          );
        } else {
          this.#options.log(
            `[${PROJECT_NAME}] room ${room.id} memo receipt ${receipt.status}: ${receipt.error ?? "no details"}`,
          );
        }
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        this.#options.log(`[${PROJECT_NAME}] room ${room.id} memo receipt threw: ${detail}`);
        this.#sendToRoom(room.id, {
          type: "memo_receipt",
          roomId: room.id,
          receipt: unavailableMemoReceipt(
            input,
            `The memo receipt could not be written: ${detail}`.slice(0, 500),
            writer.feePayer,
          ),
          serverTime: serverTime(),
        });
      });
  }

  #sendToRoom(roomId: string, message: ServerMessage): void {
    const players = this.#roomSockets.get(roomId);
    if (players === undefined) return;
    for (const playerId of players) {
      const connection = this.#connections.get(playerId);
      if (connection !== undefined) this.#send(connection, message);
    }
  }

  #sendToPlayer(playerId: string, message: ServerMessage): void {
    const connection = this.#connections.get(playerId);
    if (connection === undefined) return;
    if ("roomId" in message && connection.roomId !== message.roomId) return;
    this.#send(connection, message);
  }

  #send(connection: Connection, message: ServerMessage): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    try {
      connection.socket.send(JSON.stringify(message));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.#options.log(`[${PROJECT_NAME}] send failed: ${detail}`);
    }
  }

  #sendError(connection: Connection, code: ServerErrorCode, message: string, requestType?: string): void {
    this.#send(connection, {
      type: "error",
      code,
      message,
      ...(requestType === undefined ? {} : { requestType }),
      serverTime: nowIso(this.#options.now),
    });
  }

  #roomOf(connection: Connection): Room | undefined {
    if (connection.roomId === null) return undefined;
    return this.#rooms.get(connection.roomId);
  }

  #bind(connection: Connection, room: Room): void {
    connection.roomId = room.id;
    const players = this.#roomSockets.get(room.id) ?? new Set<string>();
    players.add(connection.playerId);
    this.#roomSockets.set(room.id, players);
  }

  #unbind(connection: Connection): void {
    if (connection.roomId === null) return;
    const players = this.#roomSockets.get(connection.roomId);
    players?.delete(connection.playerId);
    if (players !== undefined && players.size === 0) this.#roomSockets.delete(connection.roomId);
    connection.roomId = null;
  }

  /**
   * Reconnect: the new socket takes over the old seat identity. Any socket still
   * holding that identity is closed first, so one seat never has two writers.
   */
  #adoptSeat(connection: Connection, seatId: string): void {
    this.#connections.delete(connection.playerId);
    this.#sessionTokens.delete(connection.playerId);

    const previous = this.#connections.get(seatId);
    if (previous !== undefined && previous !== connection) {
      this.#unbind(previous);
      try {
        previous.socket.close(WS_CLOSE_REPLACED, "seat resumed from another connection");
      } catch {
        previous.socket.terminate();
      }
    }

    connection.playerId = seatId;
    connection.walletAddress = this.#playerWallets.get(seatId) ?? null;
    this.#connections.set(seatId, connection);
  }

  #handleAuthWallet(
    connection: Connection,
    message: { wallet: string; signature: string; issuedAt: string },
  ): void {
    const result = verifyWalletAuthSignature({
      playerId: connection.playerId,
      nonce: connection.authNonce,
      wallet: message.wallet,
      signature: message.signature,
      issuedAt: message.issuedAt,
      nowMs: this.#options.now(),
    });
    if (!result.ok) {
      this.#sendError(connection, result.code, result.message, "auth_wallet");
      return;
    }

    connection.walletAddress = result.wallet;
    connection.authNonce = randomBytes(16).toString("hex");
    this.#playerWallets.set(connection.playerId, result.wallet);

    const room = this.#roomOf(connection);
    if (room !== undefined) {
      room.setWallet(connection.playerId, result.wallet);
      this.#route(room);
    }

    this.#send(connection, {
      type: "wallet_authed",
      playerId: connection.playerId,
      wallet: result.wallet,
      cluster: SOLANA_CLUSTER,
      serverTime: nowIso(this.#options.now),
    });
    this.#options.log(
      `[${PROJECT_NAME}] wallet verified (${SOLANA_CLUSTER}): ${result.wallet.slice(0, 4)}…${result.wallet.slice(-4)}`,
    );
  }

  #handleClearWallet(connection: Connection): void {
    connection.walletAddress = null;
    this.#playerWallets.delete(connection.playerId);

    const room = this.#roomOf(connection);
    if (room !== undefined && room.status === "lobby") {
      room.setWallet(connection.playerId, null);
      this.#route(room);
    }

    this.#send(connection, {
      type: "wallet_authed",
      playerId: connection.playerId,
      wallet: null,
      cluster: SOLANA_CLUSTER,
      serverTime: nowIso(this.#options.now),
    });
  }
}
