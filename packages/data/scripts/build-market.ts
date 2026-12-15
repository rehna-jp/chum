/**
 * Builds the web app's live market snapshot: the basket report plus a price
 * mark and hourly candles for every candidate, all from Coingecko.
 *
 *   npm run market:snapshot
 *   npm run market:snapshot -- --limit 12 --days 7
 *   npm run market:snapshot -- --fresh
 *
 * The snapshot is committed so `apps/web` works offline and never needs the Pro
 * key. Every number keeps its fetch time; nothing is interpolated or filled in.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import {
  CoingeckoClient,
  CoingeckoError,
  MARKET_DIR,
  MARKET_ENDPOINTS,
  MARKET_SCHEMA_VERSION,
  MARKET_SNAPSHOT_FILE,
  buildBasket,
  defaultCacheDir,
  loadEnvFile,
  normalizeOhlcv,
  normalizeTokenPrice,
  type BasketReport,
  type MarketChart,
  type MarketPrice,
  type MarketSnapshot,
  type MarketTokenMarket,
} from "../src/index.js";

interface Args {
  limit: number;
  days: number;
  fresh: boolean;
}

function parsePositiveInt(flag: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${flag} expects a positive integer`);
  return value;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { limit: 12, days: 7, fresh: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--limit") args.limit = parsePositiveInt(flag, argv[++index], args.limit);
    else if (flag === "--days") args.days = parsePositiveInt(flag, argv[++index], args.days);
    else if (flag === "--fresh") args.fresh = true;
    else if (flag === "--help" || flag === "-h") {
      console.log("usage: npm run market:snapshot -- [--limit 12] [--days 7] [--fresh]");
      process.exit(0);
    } else {
      throw new Error(`unknown flag "${flag}"`);
    }
  }
  if (args.days > 30) throw new Error("--days is capped at 30 (hour candles)");
  return args;
}

function errorMessage(error: unknown): string {
  if (error instanceof CoingeckoError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

const usd = (value: number | null): string => {
  if (value === null) return "unavailable";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  return `$${value.toFixed(2)}`;
};

async function collectTokenData(
  client: CoingeckoClient,
  report: BasketReport,
  days: number,
  fresh: boolean,
): Promise<MarketTokenMarket[]> {
  const mints = report.candidates.map((candidate) => candidate.mint);

  let pricesByMint = new Map<string, MarketPrice>();
  let priceFetchedAt = new Date().toISOString();
  let priceError: string | null = null;

  if (mints.length > 0) {
    try {
      const result = await client.getTokenPrice(
        {
          addresses: mints,
          includeMarketCap: true,
          include24hrVol: true,
          include24hrPriceChange: true,
          includeTotalReserveInUsd: true,
        },
        { fresh },
      );
      priceFetchedAt = result.provenance.fetchedAt;
      pricesByMint = new Map(
        mints.map((mint) => {
          const normalized = normalizeTokenPrice(result.data, mint);
          return [
            mint,
            {
              usd: normalized.priceUsd,
              marketCapUsd: normalized.marketCapUsd,
              h24VolumeUsd: normalized.h24VolumeUsd,
              h24ChangePct: normalized.h24ChangePct,
              totalReserveUsd: normalized.totalReserveUsd,
              lastTradeAt: normalized.lastTradeAt,
              fetchedAt: result.provenance.fetchedAt,
            } satisfies MarketPrice,
          ];
        }),
      );
    } catch (error) {
      priceError = errorMessage(error);
      console.warn(`  ! token price batch failed: ${priceError}`);
    }
  }

  const tokens: MarketTokenMarket[] = [];
  for (const [index, verdict] of report.candidates.entries()) {
    const label = verdict.symbol ?? verdict.mint.slice(0, 8);
    let chart: MarketChart | null = null;
    let chartError: string | null = null;

    try {
      const result = await client.getPoolOhlcv(
        {
          poolAddress: verdict.poolAddress,
          timeframe: "hour",
          aggregate: 1,
          limit: days * 24,
          currency: "usd",
        },
        { fresh },
      );
      const normalized = normalizeOhlcv(result.data);
      if (normalized.candles.length === 0) {
        chartError = "Coingecko returned no hourly candles for this pool.";
      } else {
        chart = {
          timeframe: "hour",
          aggregate: 1,
          currency: "usd",
          endpoint: MARKET_ENDPOINTS.poolOhlcv,
          fetchedAt: result.provenance.fetchedAt,
          candles: normalized.candles.map((candle) => [
            candle.timestamp,
            candle.open,
            candle.high,
            candle.low,
            candle.close,
            candle.volume,
          ]),
        };
      }
    } catch (error) {
      chartError = errorMessage(error);
    }

    const price = pricesByMint.get(verdict.mint) ?? null;
    console.log(
      `  ${String(index + 1).padStart(2)}/${report.candidates.length} ${label.padEnd(10)} ` +
        `liq ${usd(verdict.metrics.liquidityUsd).padStart(9)}  ` +
        `mark ${usd(price?.usd ?? null).padStart(10)}  ` +
        `${chart ? `${chart.candles.length} candles` : `chart unavailable: ${chartError}`}`,
    );

    tokens.push({
      mint: verdict.mint,
      price,
      priceError: price ? null : priceError ?? "No price returned for this mint.",
      chart,
      chartError,
    });
  }

  return tokens;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  loadEnvFile();
  const client = new CoingeckoClient({
    onRetry: (event) =>
      console.warn(
        `  ! rate limit / transient error (${event.status ?? "network"}): retrying in ${event.delayMs}ms`,
      ),
  });

  console.log("Chum — market snapshot");
  console.log(`cache ${defaultCacheDir()}${args.fresh ? " (bypassed)" : ""}`);

  const report = await buildBasket({
    client,
    config: { maxCandidates: args.limit },
    fresh: args.fresh,
  });

  console.log(
    `basket: ${report.candidates.length} candidates, ${report.admitted.length} admitted, ` +
      `${report.rejected.length} rejected (${report.apiCalls} calls)`,
  );

  const tokens = await collectTokenData(client, report, args.days, args.fresh);

  const snapshot: MarketSnapshot = {
    schemaVersion: MARKET_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    network: "solana",
    source: "coingecko",
    mode: "live_snapshot",
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: COINGECKO_ATTRIBUTION_URL,
    endpoints: {
      basket: ["new_pools", "trending_pools", "megafilter"],
      tokenPrice: MARKET_ENDPOINTS.tokenPrice,
      poolOhlcv: MARKET_ENDPOINTS.poolOhlcv,
    },
    basket: report,
    tokens,
    notes: [
      `Live snapshot generated ${new Date().toISOString()} from Coingecko. This is not a live stream: every card shows its own fetch time and cached data keeps the original fetch time.`,
      "Liquidity is each token's deepest pool reserve_in_usd at fetch time. It is the L used by the fill model, not a historical reserve and not a promise of depth.",
      `Candles are hourly OHLCV from the same pool, ${args.days} days back. They are raw Coingecko rows: no candle is interpolated, smoothed or generated.`,
      "Rejected candidates are kept in the snapshot on purpose. Seeing why a token was excluded is part of the product.",
      `Pricing model: constant-product approximation (R = liquidity / 2), 0.30% fee, 5% of pool liquidity per trade. It is an approximation of AMM execution, not a route simulation.`,
      `Data provided by CoinGecko — ${COINGECKO_ATTRIBUTION_URL}`,
    ],
  };

  mkdirSync(MARKET_DIR, { recursive: true });
  const path = join(MARKET_DIR, MARKET_SNAPSHOT_FILE);
  writeFileSync(path, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(`wrote ${path}`);
  console.log(`${COINGECKO_ATTRIBUTION} · ${COINGECKO_ATTRIBUTION_URL}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
