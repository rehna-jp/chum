/**
 * Live mode market catalog and Coingecko feed setup for the game server.
 *
 * Admitted tokens come from the validated safety-filtered market snapshot
 * (`data/market/latest.json`), and live prices come from `LivePriceFeed`
 * polling Coingecko's batched onchain `token_price` endpoint into a short TWAP.
 *
 * If the API key is missing, the snapshot is absent, or Coingecko is
 * unreachable, the server never invents prices or crashes Replay mode: it
 * reports `unavailable` / `degraded` with a plain-language reason so clients
 * can fall back to Replay cleanly.
 */

import { join } from "node:path";
import {
  COINGECKO_ATTRIBUTION,
  DEFAULT_TWAP_MIN_SAMPLES,
  DEFAULT_TWAP_WINDOW_MS,
} from "@chum/core";
import {
  CoingeckoClient,
  DEFAULT_LIVE_POLL_MS,
  LIVE_COINGECKO_ENDPOINT,
  LivePriceFeed,
  MARKET_DIR,
  MARKET_SNAPSHOT_FILE,
  loadMarketSnapshot,
  type BasketVerdict,
  type LivePollResult,
  type MarketSnapshot,
} from "@chum/data";
import type {
  LiveFeedState,
  PublicLiveFeedInfo,
  PublicLiveMarket,
  PublicScenarioSummary,
  PublicTokenSummary,
} from "@chum/protocol";

export interface LiveMarketEntry {
  mint: string;
  market: PublicLiveMarket;
  token: PublicTokenSummary;
  buildScenario: (createdAt: string) => PublicScenarioSummary;
}

export interface LiveFeedConfigSummary {
  pollMs?: number;
  windowMs?: number;
  minSamples?: number;
  maxStalenessMs?: number;
}

function isoDate(value: string): string {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? new Date(0).toISOString() : new Date(parsed).toISOString();
}

function buildLiveDisclosure(
  symbol: string,
  basketFetchedAt: string,
  pollMs: number,
  windowMs: number,
  minSamples: number,
): string {
  const pollSec = (pollMs / 1000).toFixed(0);
  const windowSec = (windowMs / 1000).toFixed(0);
  return [
    `Live mode for ${symbol} (admitted by the safety basket filter on ${isoDate(basketFetchedAt)}).`,
    `Marks are a ${windowSec}s TWAP (at least ${minSamples} observations) over Coingecko onchain token prices polled every ${pollSec}s, using the minimum pool reserve seen in the window.`,
    "If Coingecko data is missing, warming up, rate-limited, or stale, the mark becomes unavailable rather than carrying forward a stale price.",
    COINGECKO_ATTRIBUTION,
  ].join(" ");
}

function entryFromMarket(
  market: PublicLiveMarket,
  config: { pollMs: number; windowMs: number; minSamples: number },
): LiveMarketEntry {
  const token: PublicTokenSummary = {
    mint: market.mint,
    symbol: market.symbol,
    name: market.name,
    poolAddress: market.poolAddress,
    liquidityUsd: market.liquidityUsd,
    liquidityFetchedAt: market.basketFetchedAt,
    liquidityIsSnapshot: false,
    liquidityNote:
      "Live rounds use the minimum total_reserve_in_usd observed in the current TWAP window; this basket value is only the admission baseline.",
  };

  const disclosure =
    market.disclosure ||
    buildLiveDisclosure(
      market.symbol,
      market.basketFetchedAt,
      config.pollMs,
      config.windowMs,
      config.minSamples,
    );

  return {
    mint: market.mint,
    market: { ...market, disclosure },
    token,
    buildScenario: (createdAt: string): PublicScenarioSummary => ({
      id: `live:${market.mint}`,
      label: `${market.symbol} — Live TWAP`,
      kind: "live",
      symbol: market.symbol,
      mint: market.mint,
      poolAddress: market.poolAddress,
      context: `Live Coingecko onchain ${market.symbol} pool (${market.dexId ?? "Solana DEX"}), safety-filtered basket admission.`,
      window: { start: createdAt, end: createdAt },
      candleCount: 0,
      changePct: 0,
      maxDrawdownPct: 0,
      maxRunupPct: 0,
      fetchedAt: market.basketFetchedAt,
      source: "coingecko",
      attribution: market.attribution,
      disclosure,
    }),
  };
}

function marketFromVerdict(
  verdict: BasketVerdict,
  snapshot: MarketSnapshot,
  config: { pollMs: number; windowMs: number; minSamples: number },
): PublicLiveMarket | null {
  const liquidityUsd = verdict.metrics.liquidityUsd;
  if (liquidityUsd === null || !Number.isFinite(liquidityUsd) || liquidityUsd <= 0) return null;
  const symbol = verdict.symbol ?? verdict.mint.slice(0, 6);
  const name = verdict.name ?? symbol;
  const basketFetchedAt = isoDate(verdict.provenance.poolsFetchedAt ?? snapshot.generatedAt);
  return {
    mint: verdict.mint,
    symbol,
    name,
    poolAddress: verdict.poolAddress,
    dexId: verdict.dexId,
    liquidityUsd,
    basketFetchedAt,
    source: "coingecko",
    attribution: snapshot.attribution,
    disclosure: buildLiveDisclosure(
      symbol,
      basketFetchedAt,
      config.pollMs,
      config.windowMs,
      config.minSamples,
    ),
  };
}

export class LiveMarketCatalog {
  readonly error: string | null;
  readonly #entries: Map<string, LiveMarketEntry>;

  private constructor(entries: LiveMarketEntry[], error: string | null) {
    this.error = error;
    this.#entries = new Map(entries.map((entry) => [entry.mint, entry]));
  }

  static load(
    path: string = join(MARKET_DIR, MARKET_SNAPSHOT_FILE),
    config: { pollMs?: number; windowMs?: number; minSamples?: number } = {},
  ): LiveMarketCatalog {
    const resolvedConfig = {
      pollMs: config.pollMs ?? DEFAULT_LIVE_POLL_MS,
      windowMs: config.windowMs ?? DEFAULT_TWAP_WINDOW_MS,
      minSamples: config.minSamples ?? DEFAULT_TWAP_MIN_SAMPLES,
    };

    let snapshot: MarketSnapshot;
    try {
      snapshot = loadMarketSnapshot(path);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return new LiveMarketCatalog([], detail);
    }

    const entries: LiveMarketEntry[] = [];
    for (const verdict of snapshot.basket.admitted) {
      const market = marketFromVerdict(verdict, snapshot, resolvedConfig);
      if (market !== null) entries.push(entryFromMarket(market, resolvedConfig));
    }

    if (entries.length === 0) {
      return new LiveMarketCatalog(
        [],
        "The market snapshot contains no admitted Solana tokens with usable liquidity for Live mode.",
      );
    }
    return new LiveMarketCatalog(entries, null);
  }

  static fromMarkets(
    markets: readonly PublicLiveMarket[],
    config: { pollMs?: number; windowMs?: number; minSamples?: number } = {},
  ): LiveMarketCatalog {
    const resolvedConfig = {
      pollMs: config.pollMs ?? DEFAULT_LIVE_POLL_MS,
      windowMs: config.windowMs ?? DEFAULT_TWAP_WINDOW_MS,
      minSamples: config.minSamples ?? DEFAULT_TWAP_MIN_SAMPLES,
    };
    const entries = markets.map((market) => entryFromMarket(market, resolvedConfig));
    return new LiveMarketCatalog(
      entries,
      entries.length === 0 ? "No admitted live markets configured." : null,
    );
  }

  get size(): number {
    return this.#entries.size;
  }

  mints(): string[] {
    return [...this.#entries.keys()];
  }

  has(mint: string): boolean {
    return this.#entries.has(mint);
  }

  get(mint: string): LiveMarketEntry {
    const entry = this.#entries.get(mint);
    if (entry === undefined) {
      throw new Error(`Unknown live market "${mint}". Known: ${this.mints().join(", ")}`);
    }
    return entry;
  }

  list(): PublicLiveMarket[] {
    return [...this.#entries.values()].map((entry) => entry.market);
  }
}

export function buildLiveFeedInfo(input: {
  catalog: LiveMarketCatalog;
  feed: LivePriceFeed | null;
  unavailableReason: string | null;
  defaults?: LiveFeedConfigSummary;
}): PublicLiveFeedInfo {
  const { catalog, feed, unavailableReason, defaults } = input;
  const pollMs = feed?.config.pollMs ?? defaults?.pollMs ?? DEFAULT_LIVE_POLL_MS;
  const twapWindowMs = feed?.config.windowMs ?? defaults?.windowMs ?? DEFAULT_TWAP_WINDOW_MS;
  const twapMinSamples = feed?.config.minSamples ?? defaults?.minSamples ?? DEFAULT_TWAP_MIN_SAMPLES;
  const maxStalenessMs =
    feed?.config.maxStalenessMs ?? defaults?.maxStalenessMs ?? Math.max(pollMs * 4, 12_000);
  const markets = catalog.list();

  if (feed === null || markets.length === 0) {
    return {
      enabled: false,
      state: "unavailable",
      reason:
        unavailableReason ??
        catalog.error ??
        "Live mode is unavailable on this server. Replay mode remains available offline.",
      endpoint: LIVE_COINGECKO_ENDPOINT,
      pollMs,
      twapWindowMs,
      twapMinSamples,
      maxStalenessMs,
      lastAttemptAt: null,
      lastSuccessAt: null,
      consecutiveFailures: 0,
      lastError: null,
      markets,
    };
  }

  const health = feed.health();
  let state: LiveFeedState;
  let reason: string | null = null;

  if (health.consecutiveFailures > 0) {
    state = "degraded";
    reason = health.lastError ?? "Coingecko live price polling failed; backing off.";
  } else if (!health.running && health.lastSuccessAtMs === null) {
    state = "standby";
  } else if (health.lastSuccessAtMs === null) {
    state = "warming_up";
  } else if (feed.mints.some((mint) => feed.mark(mint).ok)) {
    state = "ready";
  } else {
    state = "warming_up";
  }

  return {
    enabled: true,
    state,
    reason,
    endpoint: LIVE_COINGECKO_ENDPOINT,
    pollMs: health.pollMs,
    twapWindowMs: health.windowMs,
    twapMinSamples: health.minSamples,
    maxStalenessMs: health.maxStalenessMs,
    lastAttemptAt:
      health.lastAttemptAtMs === null ? null : new Date(health.lastAttemptAtMs).toISOString(),
    lastSuccessAt:
      health.lastSuccessAtMs === null ? null : new Date(health.lastSuccessAtMs).toISOString(),
    consecutiveFailures: health.consecutiveFailures,
    lastError: health.lastError,
    markets,
  };
}

export function createLiveFeedFromEnv(input: {
  catalog: LiveMarketCatalog;
  pollMs?: number;
  windowMs?: number;
  minSamples?: number;
  maxStalenessMs?: number;
  onPoll?: (result: LivePollResult) => void;
  log?: (line: string) => void;
}): { feed: LivePriceFeed | null; reason: string | null } {
  const { catalog } = input;
  if (catalog.size === 0) {
    return {
      feed: null,
      reason: catalog.error ?? "No admitted live markets available for Live mode.",
    };
  }

  const apiKey = process.env["COINGECKO_API_KEY"]?.trim();
  if (!apiKey) {
    return {
      feed: null,
      reason:
        "COINGECKO_API_KEY is not configured on this server. Live mode is unavailable; Replay mode remains available offline.",
    };
  }

  const pollMs = input.pollMs ?? DEFAULT_LIVE_POLL_MS;
  const maxStalenessMs = input.maxStalenessMs ?? Math.max(pollMs * 4, 12_000);
  const client = new CoingeckoClient({
    apiKey,
    onRetry: (event) => {
      input.log?.(
        `[chum] coingecko retry #${event.attempt} (${event.status ?? "network"}): ${event.reason}; waiting ${event.delayMs}ms`,
      );
    },
  });

  const feed = new LivePriceFeed({
    client,
    mints: catalog.mints(),
    pollMs,
    windowMs: input.windowMs ?? DEFAULT_TWAP_WINDOW_MS,
    minSamples: input.minSamples ?? DEFAULT_TWAP_MIN_SAMPLES,
    maxStalenessMs,
    ...(input.onPoll === undefined ? {} : { onPoll: input.onPoll }),
    ...(input.log === undefined ? {} : { log: input.log }),
  });

  return { feed, reason: null };
}
