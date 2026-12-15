import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { cache } from "react";
import {
  DEFAULT_FEE_RATE,
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
  COINGECKO_ATTRIBUTION,
} from "@chum/core";
import {
  AUTHORITY_REPORT_FILE,
  MARKET_SNAPSHOT_FILE,
  REPLAY_SCENARIOS,
  listReplayScenarios,
  loadAuthorityReport,
  loadMarketSnapshot,
  loadReplayScenario,
  type AuthorityReport,
  type BasketReport,
  type BasketVerdict,
  type MarketSnapshot,
  type MarketTokenMarket,
  type TokenAuthorityCheck,
} from "@chum/data";
import type {
  AuthorityCheckView,
  AuthoritySourceView,
  BasketCandidateView,
  BasketView,
  ChartView,
  PriceView,
  ReplayCardView,
  ScenarioView,
  TokenMetricsView,
  TokenView,
} from "./types";

/**
 * The web app reads committed Coingecko snapshots, never the API: the Pro key
 * stays in the data scripts. Paths are resolved from the app working directory
 * so `next dev` (apps/web) and a repo-root build both work.
 */
function dataDirectory(name: "market" | "replays"): string {
  const candidates = [
    process.env["CHUM_DATA_DIR"] ? join(process.env["CHUM_DATA_DIR"], name) : null,
    resolve(process.cwd(), "data", name),
    resolve(process.cwd(), "..", "..", "data", name),
    resolve(process.cwd(), "..", "data", name),
  ].filter((candidate): candidate is string => candidate !== null);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not find data/${name}. Run the app from the repo (or set CHUM_DATA_DIR) and commit the data snapshots.`,
  );
}

const snapshot = cache((): MarketSnapshot =>
  loadMarketSnapshot(join(dataDirectory("market"), MARKET_SNAPSHOT_FILE)),
);

const replayScenarios = cache(() => listReplayScenarios(dataDirectory("replays")));

/**
 * Committed on-chain authority check. A missing file is a normal "not checked"
 * state; a file that exists but is malformed is surfaced as a visible error
 * instead of being silently ignored.
 */
const authorityReport = cache((): { report: AuthorityReport | null; error: string | null } => {
  try {
    const report = loadAuthorityReport(join(dataDirectory("market"), AUTHORITY_REPORT_FILE));
    return { report, error: null };
  } catch (error) {
    return {
      report: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
});

function authorityCheckView(check: TokenAuthorityCheck | undefined): AuthorityCheckView | null {
  if (check === undefined) return null;
  return {
    status: check.status,
    overall: check.overall,
    mintAuthority: check.mintAuthority,
    freezeAuthority: check.freezeAuthority,
    tokenProgram: check.tokenProgram,
    decimals: check.decimals,
    error: check.error,
  };
}

function authoritySourceView(report: AuthorityReport): AuthoritySourceView {
  let rpcHost = report.rpcEndpoint;
  try {
    rpcHost = new URL(report.rpcEndpoint).host;
  } catch {
    // A hand-edited report may carry a non-URL label; show it as written.
  }
  const checks = report.results;
  return {
    generatedAt: report.generatedAt,
    network: report.network,
    rpcHost,
    coingeckoSnapshotGeneratedAt: report.coingeckoSnapshotGeneratedAt,
    note: report.note,
    checkedCount: checks.filter((check) => check.status === "checked").length,
    matchCount: checks.filter((check) => check.overall === "match").length,
    mismatchCount: checks.filter((check) => check.overall === "mismatch").length,
    errorCount: checks.filter((check) => check.status === "error").length,
    uncheckedCount: checks.filter((check) => check.overall === "coingecko_unknown" && check.status === "checked").length,
  };
}

function marketTokenFor(snapshotValue: MarketSnapshot, mint: string): MarketTokenMarket | null {
  return snapshotValue.tokens.find((token) => token.mint === mint) ?? null;
}

function metricsView(verdict: BasketVerdict): TokenMetricsView {
  const metrics = verdict.metrics;
  return {
    liquidityUsd: metrics.liquidityUsd,
    poolAgeHours: metrics.poolAgeHours,
    top10HolderPct: metrics.top10HolderPct,
    top10Source: metrics.top10Source,
    holdersCount: metrics.holdersCount,
    mintAuthorityActive: metrics.mintAuthorityActive,
    freezeAuthorityActive: metrics.freezeAuthorityActive,
    isHoneypot: metrics.isHoneypot,
    suspiciousReports: metrics.suspiciousReports,
    gtScore: metrics.gtScore,
  };
}

function lastClose(candles: number[][]): number | null {
  const last = candles[candles.length - 1];
  const value = last?.[4];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function firstClose(candles: number[][]): number | null {
  const value = candles[0]?.[4];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function chartChangePct(candles: number[][]): number | null {
  const first = firstClose(candles);
  const last = lastClose(candles);
  if (first === null || last === null || first <= 0) return null;
  return ((last - first) / first) * 100;
}

function marketPriceView(snapshotValue: MarketSnapshot, marketToken: MarketTokenMarket | null): PriceView {
  const chartCandles = marketToken?.chart?.candles ?? [];
  const liveMark = marketToken?.price?.usd ?? null;
  const fallbackMark = lastClose(chartCandles);
  const usd = liveMark ?? fallbackMark;

  if (liveMark !== null) {
    return {
      usd,
      label: "CoinGecko token price",
      fetchedAt: marketToken?.price?.fetchedAt ?? null,
      endpoint: snapshotValue.endpoints.tokenPrice,
      changePct: marketToken?.price?.h24ChangePct ?? null,
      changeLabel: "24h change",
      marketCapUsd: marketToken?.price?.marketCapUsd ?? null,
      h24VolumeUsd: marketToken?.price?.h24VolumeUsd ?? null,
      lastTradeAt: marketToken?.price?.lastTradeAt ?? null,
    };
  }

  return {
    usd,
    label: fallbackMark === null ? "No usable mark" : "Last hourly close",
    fetchedAt: marketToken?.chart?.fetchedAt ?? null,
    endpoint: marketToken?.chart?.endpoint ?? null,
    changePct: chartChangePct(chartCandles),
    changeLabel: "Chart change",
    marketCapUsd: null,
    h24VolumeUsd: null,
    lastTradeAt: null,
  };
}

function marketChartView(marketToken: MarketTokenMarket | null): ChartView {
  const candles = marketToken?.chart?.candles ?? [];
  return {
    candles,
    timeframe: "hour",
    fetchedAt: marketToken?.chart?.fetchedAt ?? null,
    endpoint: marketToken?.chart?.endpoint ?? "",
    label:
      candles.length > 0
        ? `${candles.length} hourly Coingecko candles`
        : "No hourly candles for this pool",
    error: marketToken?.chartError ?? null,
  };
}

function marketTokenView(
  snapshotValue: MarketSnapshot,
  verdict: BasketVerdict,
  marketToken: MarketTokenMarket | null,
): TokenView {
  const price = marketPriceView(snapshotValue, marketToken);
  const chart = marketChartView(marketToken);
  const dataErrors = [marketToken?.priceError, marketToken?.chartError].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );

  return {
    mint: verdict.mint,
    symbol: verdict.symbol ?? verdict.mint.slice(0, 6),
    name: verdict.name ?? "Unnamed token",
    poolAddress: verdict.poolAddress,
    dexId: verdict.dexId,
    mode: "market",
    passed: verdict.passed,
    failures: verdict.failures,
    warnings: verdict.warnings,
    metrics: metricsView(verdict),
    provenance: verdict.provenance,
    sources: verdict.sources,
    price,
    liquidity: {
      usd: verdict.metrics.liquidityUsd,
      fetchedAt: verdict.provenance.poolsFetchedAt,
      source: "CoinGecko · deepest pool reserve_in_usd",
      note:
        "Pool liquidity is the deepest pool's reserve_in_usd at snapshot time, held constant for the fill preview. CoinGecko does not serve historical pool reserves.",
      isSnapshot: true,
    },
    chart,
    disclosures: [
      "Prices are CoinGecko data from the committed market snapshot, not a live stream. Each card shows the original fetch time.",
      "Fills are priced by the same constant-product approximation the game server uses (R = liquidity / 2). It is not a route simulation.",
      "This screen is a preview. It does not place an order in a live room yet.",
    ],
    scenario: null,
    dataErrors,
  };
}

function replayTokenView(scenario: ReturnType<typeof loadReplayScenario>): TokenView {
  const { file } = scenario;
  const candles = file.candles;
  const usd = lastClose(candles);
  const scenarioView: ScenarioView = {
    id: file.id,
    label: file.label,
    kind: file.kind,
    summary: file.summary,
    context: file.context,
    windowStart: file.window.start,
    windowEnd: file.window.end,
    candleCount: file.stats.candleCount,
    changePct: file.stats.changePct,
    maxDrawdownPct: file.stats.maxDrawdownPct,
    maxRunupPct: file.stats.maxRunupPct,
    totalVolumeUsd: file.stats.totalVolumeUsd,
  };

  return {
    mint: file.base.address,
    symbol: file.base.symbol,
    name: file.base.name,
    poolAddress: file.poolAddress,
    dexId: file.dexId,
    mode: "replay",
    passed: null,
    failures: [],
    warnings: [],
    metrics: null,
    provenance: null,
    sources: ["replay"],
    price: {
      usd,
      label: "Last minute close in the replay window",
      fetchedAt: file.fetchedAt,
      endpoint: file.endpoint,
      changePct: file.stats.changePct,
      changeLabel: "Window change",
      marketCapUsd: null,
      h24VolumeUsd: null,
      lastTradeAt: null,
    },
    liquidity: {
      usd: file.liquidity.usd,
      fetchedAt: file.liquidity.fetchedAt,
      source: file.liquidity.source,
      note: file.liquidity.note,
      isSnapshot: true,
    },
    chart: {
      candles,
      timeframe: "minute",
      fetchedAt: file.fetchedAt,
      endpoint: file.endpoint,
      label: `${file.stats.candleCount} real minute candles · 24h window`,
      error: candles.length === 0 ? "The replay file contains no candles." : null,
    },
    disclosures: [
      "Historical replay of real CoinGecko minute candles. No price is interpolated, smoothed or generated.",
      "This is a single-token historical scenario, not a basket admission: the Live mint/freeze authority and holder-concentration filter is not applied to a past window, and this page does not claim the token passes it.",
      ...file.notes,
    ],
    scenario: scenarioView,
    dataErrors: [],
  };
}

function findReplayForMint(mint: string) {
  const definition = REPLAY_SCENARIOS.find((entry) => entry.baseMint === mint);
  if (!definition) return null;
  return loadReplayScenario(join(dataDirectory("replays"), definition.file));
}

export function getBasketView(): BasketView {
  const snapshotValue = snapshot();
  const authority = authorityReport();
  const checksByMint = new Map(
    (authority.report?.results ?? []).map((check) => [check.mint, check] as const),
  );
  const candidates: BasketCandidateView[] = snapshotValue.basket.candidates.map((verdict) => {
    const marketToken = marketTokenFor(snapshotValue, verdict.mint);
    return {
      mint: verdict.mint,
      symbol: verdict.symbol,
      name: verdict.name,
      poolAddress: verdict.poolAddress,
      dexId: verdict.dexId,
      passed: verdict.passed,
      failures: verdict.failures,
      warnings: verdict.warnings,
      metrics: metricsView(verdict),
      sources: verdict.sources,
      priceUsd: marketToken?.price?.usd ?? lastClose(marketToken?.chart?.candles ?? []),
      tokenInfoFetchedAt: verdict.provenance.tokenInfoFetchedAt,
      authorityCheck: authorityCheckView(checksByMint.get(verdict.mint)),
    };
  });

  const config = snapshotValue.basket.config;
  return {
    generatedAt: snapshotValue.generatedAt,
    candidates,
    admitted: snapshotValue.basket.admitted.length,
    rejected: snapshotValue.basket.rejected.length,
    targetMet: snapshotValue.basket.targetMet,
    rules: {
      sources: config.sources,
      targetSize: config.targetSize,
      minLiquidityUsd: config.minLiquidityUsd,
      minPoolAgeHours: config.minPoolAgeHours,
      maxTop10HolderPct: config.maxTop10HolderPct,
      requireMintAuthorityRevoked: config.requireMintAuthorityRevoked,
      requireFreezeAuthorityRevoked: config.requireFreezeAuthorityRevoked,
      rejectHoneypot: config.rejectHoneypot,
      rejectUnknownHoneypot: config.rejectUnknownHoneypot,
      feeRate: DEFAULT_FEE_RATE,
      maxPositionFraction: MAX_POSITION_FRACTION_OF_LIQUIDITY,
    },
    discovery: snapshotValue.basket.discovery.map((entry) => ({
      source: entry.source,
      pools: entry.pools,
      used: entry.used,
      error: entry.error,
    })),
    notes: snapshotValue.basket.notes,
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: snapshotValue.attributionUrl,
    authoritySource: authority.report === null ? null : authoritySourceView(authority.report),
    authorityError: authority.error,
  };
}

export function getTokenView(mint: string): TokenView | null {
  const snapshotValue = snapshot();
  const verdict = snapshotValue.basket.candidates.find((candidate) => candidate.mint === mint);
  if (verdict) {
    return marketTokenView(snapshotValue, verdict, marketTokenFor(snapshotValue, mint));
  }
  const replay = findReplayForMint(mint);
  return replay ? replayTokenView(replay) : null;
}

export function getReplayCards(): ReplayCardView[] {
  return replayScenarios().map(({ file }) => ({
    id: file.id,
    mint: file.base.address,
    symbol: file.base.symbol,
    label: file.label,
    kind: file.kind,
    summary: file.summary,
    windowStart: file.window.start,
    windowEnd: file.window.end,
    candleCount: file.stats.candleCount,
    changePct: file.stats.changePct,
    liquidityUsd: file.liquidity.usd,
    liquidityFetchedAt: file.liquidity.fetchedAt,
    fetchedAt: file.fetchedAt,
  }));
}

export function getSnapshotMeta(): { generatedAt: string; tokenCount: number; basket: BasketReport } {
  const snapshotValue = snapshot();
  return {
    generatedAt: snapshotValue.generatedAt,
    tokenCount: snapshotValue.tokens.length,
    basket: snapshotValue.basket,
  };
}
