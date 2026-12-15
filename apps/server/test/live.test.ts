/**
 * Live mode unit and WebSocket tests: TWAP marks, thin-pool spike resistance,
 * honest error/stale fallback when Coingecko data is missing, and Replay default.
 */

import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import {
  LIVE_PRICE_SOURCE,
  LivePriceFeed,
  type LivePriceClient,
  type Result,
  type SimpleTokenPriceResponse,
} from "@chum/data";
import { isPrivateServerMessage, type ClientMessage, type PublicLiveMarket, type ServerMessage } from "@chum/protocol";
import WebSocket from "ws";
import { LiveMarketCatalog, createLiveFeedFromEnv } from "../src/live.js";
import { Room } from "../src/room.js";
import { GameServer } from "../src/server.js";
import { BASE_TIME, LIMITS } from "./helpers.js";

const LIVE_MINT = "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump";

const TEST_MARKET: PublicLiveMarket = {
  mint: LIVE_MINT,
  symbol: "PUNCH",
  name: "Punch",
  poolAddress: "A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq",
  dexId: "pumpswap",
  liquidityUsd: 300_000,
  basketFetchedAt: "2026-12-14T03:32:17.626Z",
  source: "coingecko",
  attribution: "Data provided by CoinGecko",
  disclosure: "Live test market disclosure.",
};

function tokenPriceResult(
  priceUsd: string | null,
  reserveUsd: string | null = "100000",
): Result<SimpleTokenPriceResponse> {
  return {
    data: {
      data: {
        id: "solana",
        type: "simple_token_price",
        attributes: {
          token_prices: priceUsd === null ? {} : { [LIVE_MINT]: priceUsd },
          total_reserve_in_usd: reserveUsd === null ? {} : { [LIVE_MINT]: reserveUsd },
        },
      },
    },
    provenance: {
      source: "coingecko",
      endpoint: "/onchain/simple/networks/{network}/token_price/{addresses}",
      url: "https://example.test/token_price",
      cached: false,
      fetchedAt: new Date(BASE_TIME).toISOString(),
      cacheAgeMs: 0,
    },
  };
}

class LiveTestClient {
  readonly messages: ServerMessage[] = [];
  readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data) => {
      const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
      this.messages.push(JSON.parse(text) as ServerMessage);
    });
  }

  static connect(url: string): Promise<LiveTestClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const client = new LiveTestClient(socket);
      socket.once("open", () => resolve(client));
      socket.once("error", reject);
    });
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  mark(): number {
    return this.messages.length;
  }

  async waitFor<T extends ServerMessage["type"]>(
    type: T,
    timeoutMs = 8_000,
    from = 0,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const startedAt = Date.now();
    while (true) {
      for (let index = this.messages.length - 1; index >= from; index -= 1) {
        const message = this.messages[index];
        if (message !== undefined && message.type === type) {
          return message as Extract<ServerMessage, { type: T }>;
        }
      }
      if (Date.now() - startedAt > timeoutMs) {
        const seen = [...new Set(this.messages.map((message) => message.type))].join(", ");
        throw new Error(`timed out waiting for ${type}; saw: ${seen}`);
      }
      await sleep(5);
    }
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.socket.once("close", () => resolve());
      this.socket.close(1000, "done");
    });
  }
}

test("LiveMarketCatalog loads admitted tokens and fails cleanly on missing snapshot", () => {
  const realCatalog = LiveMarketCatalog.load();
  assert.ok(realCatalog.size >= 1, "committed market snapshot should provide admitted live tokens");
  assert.equal(realCatalog.error, null);

  const missing = LiveMarketCatalog.load("/tmp/does-not-exist-chum-market.json");
  assert.equal(missing.size, 0);
  assert.match(missing.error ?? "", /No market snapshot/);

  const previousKey = process.env["COINGECKO_API_KEY"];
  delete process.env["COINGECKO_API_KEY"];
  try {
    const setup = createLiveFeedFromEnv({ catalog: realCatalog });
    assert.equal(setup.feed, null);
    assert.match(setup.reason ?? "", /COINGECKO_API_KEY/);
  } finally {
    if (previousKey !== undefined) process.env["COINGECKO_API_KEY"] = previousKey;
  }
});

test("live room enforces TWAP warm-up, resists spikes, and marks stale books unpriceable", async () => {
  let clock = BASE_TIME;
  let nextPrice: string | null = "1.00";
  let nextReserve: string | null = "120000";
  let failPoll = false;

  const client: LivePriceClient = {
    async getTokenPrice() {
      if (failPoll) throw new Error("Coingecko 429 on /token_price");
      return tokenPriceResult(nextPrice, nextReserve);
    },
  };

  const feed = new LivePriceFeed({
    client,
    mints: [LIVE_MINT],
    pollMs: 3_000,
    windowMs: 15_000,
    minSamples: 3,
    maxStalenessMs: 10_000,
    now: () => clock,
  });

  const catalog = LiveMarketCatalog.fromMarkets([TEST_MARKET], {
    pollMs: 3_000,
    windowMs: 15_000,
    minSamples: 3,
  });
  const entry = catalog.get(LIVE_MINT);

  const room = new Room({
    id: "LIVE01",
    mode: "live",
    scenario: entry.buildScenario(new Date(clock).toISOString()),
    token: entry.token,
    liveSource: feed,
    totalRounds: 4,
    limits: { ...LIMITS, minPlayers: 2, maxPlayers: 4, maxWinners: 1, tickMs: 15_000 },
    now: () => clock,
  });

  room.join("p1", "Ada");
  room.join("p2", "Bo");
  assert.equal(room.start("p1").ok, true);
  room.drainEvents();

  // Warm-up: 1 sample is below minSamples=3 -> mark unavailable, orders rejected.
  await feed.pollOnce({ force: true });
  room.refreshLiveMark();
  const warmingEvents = room.drainEvents();
  const warmingMsg = warmingEvents.find((event) => event.message.type === "live_mark");
  assert.ok(warmingMsg && warmingMsg.message.type === "live_mark");
  assert.equal(warmingMsg.message.mark.priceUsd, null);
  assert.equal(warmingMsg.message.mark.twap?.available, false);
  assert.equal(warmingMsg.message.mark.twap?.reason, "warming_up");

  const refused = room.placeOrder({ playerId: "p1", mint: LIVE_MINT, side: "buy", sizeUsd: 1_000 });
  assert.equal(refused.ok, false);
  assert.equal(refused.ok === false && refused.code, "MISSING_MARK");

  // Two more samples (one with lower reserve 80k and a 1-tick manipulation spike to $50 at the edge)
  clock += 3_000;
  nextPrice = "1.00";
  nextReserve = "80000";
  await feed.pollOnce({ force: true });

  clock += 3_000;
  nextPrice = "50.00";
  nextReserve = "200000";
  await feed.pollOnce({ force: true });

  room.refreshLiveMark();
  const readyEvents = room.drainEvents();
  const readyMsg = readyEvents.find((event) => event.message.type === "live_mark");
  assert.ok(readyMsg && readyMsg.message.type === "live_mark");
  assert.equal(readyMsg.message.mark.twap?.available, true);
  assert.equal(readyMsg.message.mark.priceUsd, 1.0, "a zero-duration spike at now does not move the TWAP");
  assert.equal(readyMsg.message.mark.liquidityUsd, 80_000, "uses minimum window reserve for conservative slippage");
  assert.equal(readyMsg.message.mark.source, LIVE_PRICE_SOURCE);

  const filled = room.placeOrder({ playerId: "p1", mint: LIVE_MINT, side: "buy", sizeUsd: 1_000 });
  assert.equal(filled.ok, true);
  assert.equal(filled.ok && filled.fill.source, LIVE_PRICE_SOURCE);
  room.drainEvents();

  // Feed stalls / 429s past maxStalenessMs -> no carry-forward; open position becomes unpriceable.
  failPoll = true;
  clock += 12_000;
  await feed.pollOnce({ force: true });
  room.refreshLiveMark();

  const staleEvents = room.drainEvents();
  const staleMark = staleEvents.find((event) => event.message.type === "live_mark");
  assert.ok(staleMark && staleMark.message.type === "live_mark");
  assert.equal(staleMark.message.mark.priceUsd, null);
  assert.equal(staleMark.message.mark.twap?.reason, "stale");
  assert.match(staleMark.message.mark.twap?.lastError ?? "", /429/);

  const p1Portfolio = staleEvents.find(
    (event) => event.audience === "player" && event.playerId === "p1" && event.message.type === "portfolio",
  );
  assert.ok(p1Portfolio && p1Portfolio.message.type === "portfolio");
  assert.deepEqual(p1Portfolio.message.portfolio.unpricedMints, [LIVE_MINT]);
  assert.equal(p1Portfolio.message.portfolio.positions[0]?.priceable, false);

  const staleOrder = room.placeOrder({ playerId: "p1", mint: LIVE_MINT, side: "sell", sizeUsd: 100 });
  assert.equal(staleOrder.ok, false);
  assert.equal(staleOrder.ok === false && staleOrder.code, "MISSING_MARK");
});

test("GameServer keeps Replay as default and rejects Live mode cleanly when unavailable", async () => {
  const server = new GameServer({
    port: 0,
    minPlayers: 2,
    tickMs: 5_000,
    liveFeed: null,
    liveUnavailableReason: "COINGECKO_API_KEY missing in test",
    log: () => {},
  });
  const { url } = await server.listen();

  try {
    const client = await LiveTestClient.connect(url);
    const welcome = await client.waitFor("welcome");
    assert.equal(welcome.live?.enabled, false);
    assert.equal(welcome.live?.state, "unavailable");
    assert.match(welcome.live?.reason ?? "", /COINGECKO_API_KEY missing/);

    // Attempting Live mode fails with a clear LIVE_UNAVAILABLE error.
    client.send({ type: "create_room", mode: "live", mint: LIVE_MINT });
    const err = await client.waitFor("error");
    assert.equal(err.code, "LIVE_UNAVAILABLE");

    // Default create_room (omitting mode) creates a Replay room cleanly.
    client.send({ type: "create_room", scenarioId: welcome.scenarios[0]?.id ?? "", displayName: "Ada" });
    const state = await client.waitFor("room_state");
    assert.equal(state.room.mode, "replay");

    await client.close();
  } finally {
    await server.close();
  }
});

test("GameServer runs Live rooms over WebSocket, pushes live_mark, and stops polling on close", async () => {
  let clock = BASE_TIME;
  const feedClient: LivePriceClient = {
    async getTokenPrice() {
      return tokenPriceResult("2.50", "150000");
    },
  };
  const liveFeed = new LivePriceFeed({
    client: feedClient,
    mints: [LIVE_MINT],
    pollMs: 1_000,
    windowMs: 15_000,
    minSamples: 3,
    now: () => clock,
  });
  const liveCatalog = LiveMarketCatalog.fromMarkets([TEST_MARKET], {
    pollMs: 1_000,
    windowMs: 15_000,
    minSamples: 3,
  });

  const server = new GameServer({
    port: 0,
    minPlayers: 2,
    maxWinners: 1,
    liveTickMs: 60_000,
    liveRounds: 3,
    liveCatalog,
    liveFeed,
    now: () => clock,
    log: () => {},
  });
  const { url } = await server.listen();

  try {
    const ada = await LiveTestClient.connect(url);
    const bo = await LiveTestClient.connect(url);
    const welcomeA = await ada.waitFor("welcome");
    await bo.waitFor("welcome");
    assert.equal(welcomeA.live?.enabled, true);

    ada.send({ type: "create_room", mode: "live", mint: LIVE_MINT, displayName: "Ada" });
    const roomState = await ada.waitFor("room_state");
    assert.equal(roomState.room.mode, "live");
    assert.equal(liveFeed.running, true, "creating a live room starts polling");

    bo.send({ type: "join_room", roomId: roomState.room.id, displayName: "Bo" });
    await bo.waitFor("room_state");

    // Feed 3 observations across time before starting. (start() also kicked off the first poll.)
    await liveFeed.pollOnce({ force: true });
    clock += 2_000;
    await liveFeed.pollOnce({ force: true });
    clock += 2_000;
    await liveFeed.pollOnce({ force: true });
    clock += 2_000;
    await liveFeed.pollOnce({ force: true });

    const markBeforeStart = ada.mark();
    ada.send({ type: "start_game" });
    const started = await ada.waitFor("round_started", 5_000, markBeforeStart);
    assert.equal(started.mark.priceUsd, 2.5);
    assert.equal(started.mark.liquidityUsd, 150_000);
    assert.equal(started.mark.twap?.available, true);

    // Trigger another poll while running -> live_mark broadcast reaches both sockets without leaking books.
    const markBeforePoll = bo.mark();
    clock += 2_000;
    await liveFeed.pollOnce({ force: true });
    const liveMark = await bo.waitFor("live_mark", 5_000, markBeforePoll);
    assert.equal(liveMark.mark.priceUsd, 2.5);
    assert.equal(isPrivateServerMessage(liveMark), false);

    // Ada places a buy; Bo must never see Ada's fill.
    const adaOrderMark = ada.mark();
    ada.send({ type: "place_order", mint: LIVE_MINT, side: "buy", sizeUsd: 500 });
    const ack = await ada.waitFor("order_ack", 5_000, adaOrderMark);
    assert.equal(ack.fill.source, LIVE_PRICE_SOURCE);
    assert.equal(bo.messages.some((m) => m.type === "order_ack"), false);

    await Promise.all([ada.close(), bo.close()]);
  } finally {
    await server.close();
    assert.equal(liveFeed.running, false, "closing server stops live polling");
  }
});
