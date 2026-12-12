/**
 * End-to-end Coingecko smoke test against one real Solana token.
 *
 *   npm run fetch:token                  # discover from the newest Solana pools
 *   npm run fetch:token -- --mint <mint> # use a specific token
 *
 * It prints every value returned by Coingecko so the numbers can be checked by
 * hand against geckoterminal.com. Nothing is invented: missing fields are shown
 * as "unavailable", and a failed call exits non-zero instead of showing zeros.
 */

import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
} from "@chum/core";
import {
  DEFAULT_BASE_URL,
  SOLANA_NETWORK_ID,
  CoingeckoClient,
  CoingeckoDataError,
  CoingeckoError,
  defaultCacheDir,
  loadEnvFile,
  normalizeOhlcv,
  normalizePools,
  normalizeTokenInfo,
  normalizeTokenPrice,
  normalizeTopHolders,
  type NormalizedPool,
  type Provenance,
} from "../src/index.js";

/** Quote assets that are not "long-tail" candidates when picking from new pools. */
const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // wSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

/**
 * Default token for the smoke test only. Chosen because it is a real long-tail
 * Solana memecoin with live pools, holder data and minute candles, so every
 * endpoint returns something a human can check. Pass --discover to use the
 * newest pool instead, or --mint <address> for any other token.
 */
const DEFAULT_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // Bonk

interface Args {
  mint: string | null;
  pool: string | null;
  holders: number;
  ohlcvLimit: number;
  fresh: boolean;
  json: boolean;
  discover: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    mint: null,
    pool: null,
    holders: 10,
    ohlcvLimit: 60,
    fresh: false,
    json: false,
    discover: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case "--mint":
        if (!next) throw new Error("--mint needs a token address");
        args.mint = next;
        i += 1;
        break;
      case "--pool":
        if (!next) throw new Error("--pool needs a pool address");
        args.pool = next;
        i += 1;
        break;
      case "--holders":
        args.holders = Number(next ?? 10);
        i += 1;
        break;
      case "--ohlcv-limit":
        args.ohlcvLimit = Math.min(1000, Math.max(1, Number(next ?? 60)));
        i += 1;
        break;
      case "--fresh":
        args.fresh = true;
        break;
      case "--discover":
        args.discover = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--format":
        if (next !== "json" && next !== "text") throw new Error("--format expects json or text");
        args.json = next === "json";
        i += 1;
        break;
      default:
        if (flag?.startsWith("--")) throw new Error(`Unknown flag ${flag}`);
    }
  }
  return args;
}

const usd = (value: number | null | undefined): string =>
  value === null || value === undefined
    ? "unavailable"
    : `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 8 : 2 })}`;

const pct = (value: number | null | undefined): string =>
  value === null || value === undefined ? "unavailable" : `${value.toFixed(2)}%`;

const int = (value: number | null | undefined): string =>
  value === null || value === undefined ? "unavailable" : value.toLocaleString("en-US");

const short = (address: string): string =>
  address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;

const iso = (unixSeconds: number): string => new Date(unixSeconds * 1000).toISOString();

/** Human-readable output. Silenced by --json so stdout stays parseable. */
let log: (...args: unknown[]) => void = (...args) => console.log(...args);

function provenanceLabel(provenance: Provenance): string {
  if (!provenance.cached) return "fresh";
  const ageSeconds = Math.round(provenance.cacheAgeMs / 1000);
  return `cached ${ageSeconds}s ago`;
}

function step(label: string, result: { provenance: Provenance }): void {
  log(
    `\n▸ ${label}\n  ${result.provenance.endpoint}  [${provenanceLabel(result.provenance)}]`,
  );
}

function authority(value: boolean | null, activeText: string, revokedText: string): string {
  if (value === null) return "unknown";
  return value ? `ACTIVE — ${activeText}` : `revoked — ${revokedText}`;
}

function pickLiquidPool(pools: NormalizedPool[], preferred: string | null): NormalizedPool | null {
  if (preferred) {
    const match = pools.find((pool) => pool.poolAddress === preferred);
    if (match) return match;
  }
  const sorted = [...pools]
    .filter((pool) => pool.reserveUsd !== null)
    .sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0));
  return sorted[0] ?? pools[0] ?? null;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.json) log = () => {};
  const loadedKeys = loadEnvFile();
  const cacheDir = defaultCacheDir();

  const retries: string[] = [];
  const client = new CoingeckoClient({
    onRetry: (event) => {
      retries.push(`${event.status ?? "network"} ${event.reason} → retry #${event.attempt} in ${event.delayMs}ms`);
      console.warn(
        `  ! rate limit / transient error (${event.status ?? "network"}): retrying in ${event.delayMs}ms`,
      );
    },
  });

  if (!args.json) {
    log("Chum — Coingecko smoke test");
    log(`Network: ${SOLANA_NETWORK_ID}`);
    log(`Base URL: ${client.transport.baseUrl || DEFAULT_BASE_URL}`);
    log(`Cache: ${cacheDir}${args.fresh ? " (bypassed for this run)" : ""}`);
    log(
      `API key: ${loadedKeys.includes("COINGECKO_API_KEY") ? "loaded from .env" : "from the environment"} (value never printed)`,
    );
  }

  const callOptions = { fresh: args.fresh };
  const report: Record<string, unknown> = {};

  // 1. Ping — proves the key and the base URL before spending real calls.
  const ping = await client.ping(callOptions);
  step("Ping", ping);
  log(`  gecko_says: ${ping.data.gecko_says}`);

  // 2. Plan / rate limit / remaining credits.
  const usage = await client.usage(callOptions);
  step("API usage", usage);
  log(`  plan: ${usage.data.plan}`);
  log(`  rate limit: ${int(usage.data.rate_limit_request_per_minute)} req/min`);
  log(`  monthly calls left: ${int(usage.data.current_remaining_monthly_calls)}`);
  report["usage"] = usage.data;

  // 3. New Solana pools (discovery).
  const newPoolsRaw = await client.getNewPools(
    { include: ["base_token", "quote_token", "dex"], includeGtCommunityData: true },
    callOptions,
  );
  const newPools = normalizePools(newPoolsRaw.data);
  step("New Solana pools", newPoolsRaw);
  log(`  ${newPools.length} pools returned on page 1`);
  const newest = newPools
    .slice()
    .sort((a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1))
    .slice(0, 5);
  for (const pool of newest) {
    log(
      `  · ${pool.name.padEnd(28)} ${usd(pool.reserveUsd).padStart(14)} reserve  ` +
        `24h vol ${usd(pool.volumeUsd.h24)}  age ${pool.ageHours === null ? "unavailable" : `${pool.ageHours.toFixed(1)}h`}`,
    );
  }
  report["newPools"] = newest;

  // 4. Pick the token to inspect.
  let mint = args.mint;
  let selectionNote = "from --mint";
  if (!mint && args.discover) {
    const candidate = newest.find(
      (pool) =>
        pool.baseToken.address !== null &&
        !QUOTE_MINTS.has(pool.baseToken.address) &&
        (pool.reserveUsd ?? 0) > 0,
    );
    mint = candidate?.baseToken.address ?? null;
    selectionNote = "largest-reserve new pool (quote assets excluded)";
  }
  if (!mint) {
    mint = DEFAULT_MINT;
    selectionNote = "demo default; pass --discover for the newest pool or --mint <address>";
  }
  log(`\nSelected token: ${mint} (${selectionNote})`);

  // 5. Token info: security flags + holder concentration.
  const infoRaw = await client.getTokenInfo({ address: mint }, callOptions);
  const info = normalizeTokenInfo(infoRaw.data);
  step("Token info (security)", infoRaw);
  log(`  ${info.name ?? "unavailable"} (${info.symbol ?? "?"}) · ${info.mint}`);
  log(`  decimals: ${int(info.decimals)} · CoinGecko id: ${info.coingeckoCoinId ?? "unavailable"}`);
  log(`  mint authority:   ${authority(info.mintAuthorityActive, "deployer can mint more", "supply is fixed")}`);
  log(`  freeze authority: ${authority(info.freezeAuthorityActive, "deployer can freeze wallets", "holders cannot be frozen")}`);
  log(`  honeypot flag: ${info.isHoneypot ?? "unavailable"}`);
  log(`  holders: ${int(info.holdersCount)} · top 10 hold ${pct(info.top10HolderPct)}`);
  log(`  GeckoTerminal score: ${info.gtScore === null ? "unavailable" : info.gtScore.toFixed(2)}${info.gtVerified ? " (verified)" : ""}`);
  report["tokenInfo"] = info;

  // 6. Top holders. A token Coingecko has not indexed yet returns 404 — show
  // that plainly and keep going, rather than inventing a concentration figure.
  let holders: ReturnType<typeof normalizeTopHolders> | null = null;
  let holdersUnavailable: string | null = null;
  try {
    const holdersRaw = await client.getTopHolders(
      { address: mint, holders: args.holders },
      callOptions,
    );
    holders = normalizeTopHolders(holdersRaw.data);
    step(`Top ${args.holders} holders`, holdersRaw);
    log(`  updated: ${holders.lastUpdatedAt ?? "unavailable"}`);
    for (const holder of holders.holders) {
      log(
        `  ${String(holder.rank).padStart(2)}. ${short(holder.address)}  ${pct(holder.percentage).padStart(8)}  ${usd(holder.valueUsd).padStart(15)}${holder.label ? `  (${holder.label})` : ""}`,
      );
    }
    log(`  sum shown: ${pct(holders.topHoldersPct)}`);
  } catch (error) {
    if (!(error instanceof CoingeckoError) || error.status !== 404) throw error;
    holdersUnavailable = "Coingecko has no holder data for this token yet (HTTP 404)";
    log(`\n▸ Top ${args.holders} holders\n  ${holdersUnavailable}`);
  }
  report["topHolders"] = holders ?? { unavailable: holdersUnavailable };

  // 7. Top pools — the fill engine uses reserve_in_usd as liquidity.
  const poolsRaw = await client.getTokenTopPools(
    { address: mint, include: ["base_token", "quote_token", "dex"] },
    callOptions,
  );
  const pools = normalizePools(poolsRaw.data);
  step("Token top pools", poolsRaw);
  for (const pool of pools.slice(0, 5)) {
    log(
      `  · ${pool.dexId ?? "?"}  ${short(pool.poolAddress)}  reserve ${usd(pool.reserveUsd).padStart(14)}  ` +
        `24h vol ${usd(pool.volumeUsd.h24).padStart(14)}  age ${pool.ageHours === null ? "?" : `${pool.ageHours.toFixed(0)}h`}`,
    );
  }
  const pool = pickLiquidPool(pools, args.pool);
  if (!pool) {
    throw new CoingeckoDataError("token_top_pools", "no pools returned for this token");
  }
  log(`  using pool ${pool.poolAddress} (${pool.dexId ?? "unknown dex"}, reserve ${usd(pool.reserveUsd)})`);
  report["pools"] = pools;

  // 8. Live price mark.
  const priceRaw = await client.getTokenPrice(
    {
      addresses: mint,
      includeMarketCap: true,
      include24hrVol: true,
      include24hrPriceChange: true,
      includeTotalReserveInUsd: true,
    },
    callOptions,
  );
  const price = normalizeTokenPrice(priceRaw.data, mint);
  step("Token price", priceRaw);
  log(`  price USD: ${usd(price.priceUsd)}`);
  log(`  market cap: ${usd(price.marketCapUsd)} · 24h vol: ${usd(price.h24VolumeUsd)}`);
  log(`  24h change: ${pct(price.h24ChangePct)} · total reserve: ${usd(price.totalReserveUsd)}`);
  log(`  last trade: ${price.lastTradeAt ?? "unavailable"}`);
  report["price"] = price;

  // 9. Minute candles — the Replay and storm inputs.
  const ohlcvRaw = await client.getPoolOhlcv(
    { poolAddress: pool.poolAddress, timeframe: "minute", aggregate: 1, limit: args.ohlcvLimit },
    callOptions,
  );
  const ohlcv = normalizeOhlcv(ohlcvRaw.data);
  step(`Pool OHLCV · minute · ${ohlcv.base?.symbol ?? "?"}/${ohlcv.quote?.symbol ?? "?"}`, ohlcvRaw);
  log(`  candles: ${ohlcv.candles.length} (dropped ${ohlcv.dropped} malformed rows)`);
  if (ohlcv.candles.length === 0) {
    log("  no minute candles returned for this pool — try another pool with --pool");
  } else {
    const first = ohlcv.candles[0];
    const last = ohlcv.candles[ohlcv.candles.length - 1];
    if (first && last) {
      log(`  window: ${iso(first.timestamp)} → ${iso(last.timestamp)}`);
      log(`  last close: ${usd(last.close)} · window high ${usd(Math.max(...ohlcv.candles.map((c) => c.high)))} · low ${usd(Math.min(...ohlcv.candles.map((c) => c.low)))}`);
      log(`  total volume (USD): ${usd(ohlcv.candles.reduce((sum, c) => sum + c.volume, 0))}`);
      const malformed = ohlcv.candles.filter(
        (c) => c.high < c.low || c.open > c.high || c.close > c.high || c.open < c.low || c.close < c.low,
      ).length;
      log(`  consistency check: ${malformed === 0 ? "all candles have low ≤ open/close ≤ high" : `${malformed} candles break low ≤ open/close ≤ high`}`);
      log("  last 5 candles (ISO · open · high · low · close · volume USD):");
      for (const candle of ohlcv.candles.slice(-5)) {
        log(
          `    ${iso(candle.timestamp)}  ${candle.open.toPrecision(6)}  ${candle.high.toPrecision(6)}  ${candle.low.toPrecision(6)}  ${candle.close.toPrecision(6)}  ${candle.volume.toFixed(2)}`,
        );
      }
    }
  }
  report["ohlcv"] = ohlcv;

  // Summary + attribution.
  const summary = {
    attribution: `${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`,
    network: SOLANA_NETWORK_ID,
    mint,
    selectedPool: pool.poolAddress,
    httpRequests: client.requestCount,
    retries,
    doneAt: new Date().toISOString(),
  };
  report["summary"] = summary;

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  log("\n" + "-".repeat(72));
  log(`${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`);
  log(`HTTP requests sent: ${client.requestCount} · retries: ${retries.length}`);
  log("All values above came from the Coingecko API for this run (or a labelled cache entry).");
  log("Verify by hand: https://www.geckoterminal.com/solana/pools/" + pool.poolAddress);
}

main().catch((error: unknown) => {
  if (error instanceof CoingeckoError) {
    console.error(`\nCoingecko error${error.status === undefined ? "" : ` (HTTP ${error.status})`}: ${error.message}`);
    if (error.status === 401) {
      console.error("Check that COINGECKO_API_KEY is a Pro key and that the base URL is pro-api.coingecko.com.");
    }
    if (error.status === 403 || error.code === 10005) {
      console.error("This endpoint may not be included in the current Coingecko plan.");
    }
  } else if (error instanceof CoingeckoDataError) {
    console.error(`\nUnusable data: ${error.message}`);
  } else {
    console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exitCode = 1;
});
