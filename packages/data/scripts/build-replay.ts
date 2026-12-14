/**
 * Builds the cached Replay scenarios in `data/replays/`.
 *
 *   npm run replay:build                 # all approved scenarios
 *   npm run replay:build -- --only ponke-crash-2026-12-11
 *   npm run replay:build -- --fresh      # bypass the HTTP cache
 *
 * Every candle is real Coingecko pool OHLCV for the approved window. Gaps are
 * preserved (the API skips minutes with no swaps); nothing is interpolated or
 * synthesised. The pool's current reserve is stored as a labelled snapshot
 * because Coingecko does not expose historical reserves.
 */

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
  ReplayPlayback,
  type ReplayCandle,
} from "@chum/core";
import {
  REPLAY_DIR,
  REPLAY_SCENARIOS,
  REPLAY_SCHEMA_VERSION,
  type ReplayIndex,
  type ReplayScenarioDefinition,
  type ReplayScenarioFile,
  CoingeckoClient,
  CoingeckoDataError,
  CoingeckoError,
  ENDPOINTS,
  SOLANA_NETWORK_ID,
  computeReplayStats,
  defaultCacheDir,
  loadEnvFile,
  loadReplayScenario,
  normalizeOhlcv,
  normalizePools,
  type OhlcvCandle,
} from "../src/index.js";

const MIN_CANDLES = 30;
/** How far the first/last candle may sit from the requested window edge. */
const MAX_EDGE_GAP_SECONDS = 3 * 60 * 60;
const MAX_PAGES = 40;

interface Args {
  only: string[];
  fresh: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { only: [], fresh: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case "--only":
        if (!next) throw new Error("--only needs a scenario id");
        args.only.push(next);
        i += 1;
        break;
      case "--fresh":
        args.fresh = true;
        break;
      default:
        if (flag?.startsWith("--")) throw new Error(`Unknown flag ${flag}`);
    }
  }
  return args;
}

const usd = (value: number): string =>
  `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 8 : 2 })}`;

const pct = (value: number): string => `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;

const iso = (unixSeconds: number): string => new Date(unixSeconds * 1000).toISOString();

interface WindowData {
  candles: OhlcvCandle[];
  base: { name: string; symbol: string; address: string };
  quote: { name: string; symbol: string; address: string };
  fetchedAt: string;
  droppedRows: number;
  pages: number;
}

async function fetchWindow(
  client: CoingeckoClient,
  definition: ReplayScenarioDefinition,
  fresh: boolean,
): Promise<WindowData> {
  const startTs = Math.floor(Date.parse(definition.windowStart) / 1000);
  const endTs = Math.floor(Date.parse(definition.windowEnd) / 1000);
  if (!Number.isFinite(startTs) || !Number.isFinite(endTs) || startTs >= endTs) {
    throw new Error(`Scenario ${definition.id} has an invalid window`);
  }

  const collected = new Map<number, OhlcvCandle>();
  let beforeTimestamp = endTs + 1;
  let base: WindowData["base"] | null = null;
  let quote: WindowData["quote"] | null = null;
  let fetchedAt = "";
  let droppedRows = 0;
  let pages = 0;

  while (pages < MAX_PAGES) {
    const result = await client.getPoolOhlcv(
      {
        poolAddress: definition.poolAddress,
        timeframe: "minute",
        aggregate: 1,
        limit: 1000,
        beforeTimestamp,
        currency: "usd",
        includeEmptyIntervals: false,
      },
      { fresh },
    );
    const normalized = normalizeOhlcv(result.data);
    pages += 1;
    droppedRows += normalized.dropped;
    if (result.provenance.fetchedAt > fetchedAt) fetchedAt = result.provenance.fetchedAt;

    if (normalized.base) {
      base = normalized.base;
    }
    if (normalized.quote) {
      quote = normalized.quote;
    }
    if (normalized.candles.length === 0) break;

    for (const candle of normalized.candles) {
      if (candle.timestamp >= startTs && candle.timestamp <= endTs) {
        collected.set(candle.timestamp, candle);
      }
    }

    const oldest = normalized.candles[0]?.timestamp;
    if (oldest === undefined || oldest <= startTs) break;
    beforeTimestamp = oldest - 1;
  }

  const candles = [...collected.values()].sort((a, b) => a.timestamp - b.timestamp);
  if (candles.length < MIN_CANDLES) {
    throw new CoingeckoDataError(
      ENDPOINTS.poolOhlcv,
      `only ${candles.length} minute candles for ${definition.id}; need at least ${MIN_CANDLES}`,
    );
  }
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (first === undefined || last === undefined) {
    throw new CoingeckoDataError(ENDPOINTS.poolOhlcv, `no minute candles for ${definition.id}`);
  }
  if (first.timestamp - startTs > MAX_EDGE_GAP_SECONDS) {
    throw new CoingeckoDataError(
      ENDPOINTS.poolOhlcv,
      `${definition.id}: first candle is ${iso(first.timestamp)}, more than ${MAX_EDGE_GAP_SECONDS / 3600}h after the window start`,
    );
  }
  if (endTs - last.timestamp > MAX_EDGE_GAP_SECONDS) {
    throw new CoingeckoDataError(
      ENDPOINTS.poolOhlcv,
      `${definition.id}: last candle is ${iso(last.timestamp)}, more than ${MAX_EDGE_GAP_SECONDS / 3600}h before the window end`,
    );
  }
  if (!base || !quote) {
    throw new CoingeckoDataError(ENDPOINTS.poolOhlcv, `${definition.id}: response has no base/quote metadata`);
  }
  if (base.address !== definition.baseMint) {
    throw new CoingeckoDataError(
      ENDPOINTS.poolOhlcv,
      `${definition.id}: pool base ${base.address} does not match the approved mint ${definition.baseMint}`,
    );
  }

  return { candles, base, quote, fetchedAt, droppedRows, pages };
}

interface LiquiditySnapshot {
  usd: number;
  fetchedAt: string;
  dexId: string | null;
}

async function fetchLiquiditySnapshot(
  client: CoingeckoClient,
  definition: ReplayScenarioDefinition,
  fresh: boolean,
): Promise<LiquiditySnapshot> {
  const result = await client.getTokenTopPools(
    { address: definition.baseMint, include: ["base_token", "quote_token", "dex"] },
    { fresh },
  );
  const pools = normalizePools(result.data);
  const pool = pools.find((candidate) => candidate.poolAddress === definition.poolAddress);
  if (!pool) {
    throw new CoingeckoDataError(
      ENDPOINTS.tokenTopPools,
      `${definition.id}: pool ${definition.poolAddress} is not in the token's top pools`,
    );
  }
  if (pool.reserveUsd === null || !(pool.reserveUsd > 0)) {
    throw new CoingeckoDataError(
      ENDPOINTS.tokenTopPools,
      `${definition.id}: reserve_in_usd is unavailable; refusing to invent liquidity`,
    );
  }
  return { usd: pool.reserveUsd, fetchedAt: result.provenance.fetchedAt, dexId: pool.dexId };
}

function hoursBetween(startTs: number, endTs: number): number {
  return Math.round((endTs - startTs) / 3600);
}

function buildFile(
  definition: ReplayScenarioDefinition,
  windowData: WindowData,
  liquidity: LiquiditySnapshot,
): ReplayScenarioFile {
  const candles = windowData.candles;
  const stats = computeReplayStats(candles);
  const hours = hoursBetween(
    Math.floor(Date.parse(definition.windowStart) / 1000),
    Math.floor(Date.parse(definition.windowEnd) / 1000),
  );
  const summary =
    definition.kind === "crash"
      ? `${windowData.base.symbol} fell ${Math.abs(stats.maxDrawdownPct).toFixed(1)}% from its window peak (${stats.maxDrawdownFrom} → ${stats.maxDrawdownTo}) and ended ${pct(stats.changePct)} over ${hours} hours.`
      : `${windowData.base.symbol} rose ${stats.maxRunupPct.toFixed(1)}% from its window low (${stats.maxRunupFrom} → ${stats.maxRunupTo}) and ended ${pct(stats.changePct)} over ${hours} hours.`;

  const expectedMinutes = hours * 60;
  const missingMinutes = Math.max(0, expectedMinutes - candles.length);
  const gaps =
    missingMinutes > 0
      ? `${missingMinutes} of ${expectedMinutes} minutes have no candle because the pool had no swaps; playback holds the previous close across those gaps and reports staleness.`
      : `Every minute in the window has at least one candle.`;

  const notes = [
    definition.context,
    "Prices and volume are the raw Coingecko minute candles. No candle is interpolated, smoothed or generated.",
    gaps,
    "Liquidity is a reserve_in_usd snapshot captured at the fetch time, not the pool reserve during the replay window. Coingecko does not serve historical pool reserves; the snapshot is held constant and must be labelled as such in the UI.",
    `Source: Coingecko ${ENDPOINTS.poolOhlcv} (minute, aggregate 1, currency usd). ${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`,
  ];
  if (windowData.droppedRows > 0) {
    notes.push(`${windowData.droppedRows} malformed OHLCV rows were dropped by the normalizer and are not in this file.`);
  }

  const startTs = Math.floor(Date.parse(definition.windowStart) / 1000);
  const endTs = Math.floor(Date.parse(definition.windowEnd) / 1000);

  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    id: definition.id,
    label: definition.label,
    kind: definition.kind,
    summary,
    context: definition.context,
    source: "coingecko",
    attribution: COINGECKO_ATTRIBUTION,
    endpoint: ENDPOINTS.poolOhlcv,
    fetchedAt: windowData.fetchedAt,
    network: SOLANA_NETWORK_ID,
    poolAddress: definition.poolAddress,
    dexId: liquidity.dexId,
    timeframe: "minute",
    aggregate: 1,
    currency: "usd",
    window: {
      start: new Date(startTs * 1000).toISOString(),
      end: new Date(endTs * 1000).toISOString(),
      startTs,
      endTs,
    },
    base: windowData.base,
    quote: windowData.quote,
    liquidity: {
      usd: liquidity.usd,
      fetchedAt: liquidity.fetchedAt,
      source: `GET ${ENDPOINTS.tokenTopPools} · reserve_in_usd`,
      note: "Current pool reserve snapshot, not the reserve during the replay window. Held constant during playback and labelled in the UI.",
    },
    stats,
    candles: candles.map((candle) => [
      candle.timestamp,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
    ]),
    notes,
  };
}

function buildIndex(files: Array<{ file: ReplayScenarioFile; fileName: string }>): ReplayIndex {
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    source: "coingecko",
    builtAt: new Date().toISOString(),
    attribution: COINGECKO_ATTRIBUTION,
    scenarios: files.map(({ file, fileName }) => ({
      id: file.id,
      label: file.label,
      kind: file.kind,
      symbol: file.base.symbol,
      mint: file.base.address,
      poolAddress: file.poolAddress,
      window: { start: file.window.start, end: file.window.end },
      candleCount: file.stats.candleCount,
      changePct: file.stats.changePct,
      file: fileName,
      fetchedAt: file.fetchedAt,
    })),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const loadedKeys = loadEnvFile();
  const cacheDir = defaultCacheDir();

  const selected =
    args.only.length === 0
      ? [...REPLAY_SCENARIOS]
      : REPLAY_SCENARIOS.filter((scenario) => args.only.includes(scenario.id));
  if (selected.length === 0) {
    throw new Error(
      `No matching scenario. Known ids: ${REPLAY_SCENARIOS.map((scenario) => scenario.id).join(", ")}`,
    );
  }

  const retries: string[] = [];
  const client = new CoingeckoClient({
    onRetry: (event) => {
      const line = `${event.status ?? "network"} ${event.reason} → retry #${event.attempt} in ${event.delayMs}ms`;
      retries.push(line);
      console.warn(`  ! rate limit / transient error (${event.status ?? "network"}): retrying in ${event.delayMs}ms`);
    },
  });

  console.log("Chum — Replay scenario builder");
  console.log(`Network: ${SOLANA_NETWORK_ID}`);
  console.log(`Cache: ${cacheDir}${args.fresh ? " (bypassed for this run)" : ""}`);
  console.log(
    `API key: ${loadedKeys.includes("COINGECKO_API_KEY") ? "loaded from .env" : "from the environment"} (value never printed)`,
  );

  mkdirSync(REPLAY_DIR, { recursive: true });

  const written: ReplayScenarioFile[] = [];
  for (const definition of selected) {    console.log(`\n▸ ${definition.id}`);
    console.log(`  ${definition.label} · ${definition.windowStart} → ${definition.windowEnd}`);
    const windowData = await fetchWindow(client, definition, args.fresh);
    const liquidity = await fetchLiquiditySnapshot(client, definition, args.fresh);
    const file = buildFile(definition, windowData, liquidity);

    const path = join(REPLAY_DIR, definition.file);
    writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
    written.push(file);

    const playback = new ReplayPlayback(
      {
        id: file.id,
        symbol: file.base.symbol,
        mint: file.base.address,
        poolAddress: file.poolAddress,
        candleIntervalMs: 60_000,
        candles: file.candles.map(
          (row): ReplayCandle => ({
            timestamp: row[0] ?? 0,
            open: row[1] ?? 0,
            high: row[2] ?? 0,
            low: row[3] ?? 0,
            close: row[4] ?? 0,
            volume: row[5] ?? 0,
          }),
        ),
      },
      {},
    );

    console.log(
      `  candles: ${file.stats.candleCount} · pages: ${windowData.pages} · ${hoursBetween(file.window.startTs, file.window.endTs)}h window`,
    );
    console.log(
      `  close: ${usd(file.stats.firstClose)} → ${usd(file.stats.lastClose)} (${pct(file.stats.changePct)})`,
    );
    console.log(
      `  max drawdown: ${pct(file.stats.maxDrawdownPct)} · max runup: ${pct(file.stats.maxRunupPct)}`,
    );
    console.log(
      `  rounds at default speed: ${playback.totalTicks} × ${playback.tickMs / 1000}s = ${(playback.totalTicks * playback.tickMs) / 1000}s (${playback.totalTicks + 1} marks)`,
    );
    console.log(`  liquidity snapshot: ${usd(file.liquidity.usd ?? 0)} (${file.liquidity.fetchedAt})`);
    console.log(`  wrote ${path}`);
  }

  const index = buildIndex(
    readdirSync(REPLAY_DIR)
      .filter((name) => name.endsWith(".json") && name !== "index.json")
      .sort()
      .map((fileName) => ({ fileName, file: loadReplayScenario(join(REPLAY_DIR, fileName)).file })),
  );
  const indexPath = join(REPLAY_DIR, "index.json");
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
  console.log(`\n✓ ${written.length} scenario(s) written · index: ${indexPath}`);

  console.log("\n" + "-".repeat(72));
  console.log(`${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`);
  console.log(`HTTP requests sent: ${client.requestCount} · retries: ${retries.length}`);
  console.log("Cached files contain only real Coingecko minute OHLCV for the approved windows.");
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
