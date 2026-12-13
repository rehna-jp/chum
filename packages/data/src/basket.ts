import type { CallOptions } from "./client.js";
import { SOLANA_NETWORK_ID } from "./constants.js";
import {
  normalizePools,
  normalizeTokenInfo,
  normalizeTopHolders,
  type HoneypotStatus,
  type NormalizedHolder,
  type NormalizedPool,
  type NormalizedTokenInfo,
  type NormalizedTopHolders,
} from "./normalize.js";
import type {
  PoolsListResponse,
  Result,
  TokenInfoResponse,
  TopHoldersResponse,
} from "./types.js";

/**
 * Basket builder — spec 6.1.
 *
 * A room's basket is built only from tokens that pass every safety check:
 * pool liquidity, pool age, revoked mint and freeze authorities, top-10 holder
 * concentration, and Coingecko security flags. Rejected candidates are kept in
 * the report with their reasons: showing why a token was excluded is part of
 * the product, not an error path.
 *
 * The checks themselves live in `evaluateCandidate`, a pure function over
 * prepared data. `buildBasket` only does the fetching and de-duplication, which
 * keeps the rules testable without network calls or fixtures served over HTTP.
 */

export type CandidateSource = "new_pools" | "trending_pools" | "megafilter";

export interface BasketConfig {
  /** Where candidates come from, in priority order. */
  sources: CandidateSource[];
  /** How many tokens to prepare and evaluate per run. */
  maxCandidates: number;
  /** Desired basket size; the report flags when it is not met. */
  targetSize: number;
  minLiquidityUsd: number;
  minPoolAgeHours: number;
  /** Maximum share of supply held by the top 10 addresses, in percent. */
  maxTop10HolderPct: number;
  requireMintAuthorityRevoked: boolean;
  requireFreezeAuthorityRevoked: boolean;
  /** Reject `is_honeypot: "yes"`. */
  rejectHoneypot: boolean;
  /** Also reject `is_honeypot: "unknown"`. Off by default: Solana honeypot detection is patchy. */
  rejectUnknownHoneypot: boolean;
  /** Reject above this many community suspicious reports. null disables the check. */
  maxSuspiciousReports: number | null;
  /** Use the holder list (with pool/burn addresses removed) instead of the token-info top-10 figure. */
  excludeKnownHolderAddresses: boolean;
  /** Extra addresses to ignore when computing holder concentration. */
  knownBurnAddresses: string[];
  /** Base tokens that are never basket candidates (quotes and stables). */
  excludedMints: string[];
}

export const DEFAULT_BASKET_CONFIG: BasketConfig = {
  sources: ["trending_pools", "megafilter", "new_pools"],
  maxCandidates: 18,
  targetSize: 8,
  minLiquidityUsd: 50_000,
  minPoolAgeHours: 24,
  maxTop10HolderPct: 60,
  requireMintAuthorityRevoked: true,
  requireFreezeAuthorityRevoked: true,
  rejectHoneypot: true,
  rejectUnknownHoneypot: false,
  maxSuspiciousReports: null,
  excludeKnownHolderAddresses: true,
  knownBurnAddresses: [
    "1nc1nerator11111111111111111111111111111111", // Solana incinerator
    "11111111111111111111111111111111", // System program, often the burn sink
  ],
  excludedMints: [
    "So11111111111111111111111111111111111111112", // wSOL
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  ],
};

export type BasketReasonCode =
  | "LOW_LIQUIDITY"
  | "POOL_TOO_NEW"
  | "POOL_AGE_UNKNOWN"
  | "MINT_AUTHORITY_ACTIVE"
  | "MINT_AUTHORITY_UNKNOWN"
  | "FREEZE_AUTHORITY_ACTIVE"
  | "FREEZE_AUTHORITY_UNKNOWN"
  | "TOP10_CONCENTRATION"
  | "TOP10_UNAVAILABLE"
  | "HONEYPOT"
  | "HONEYPOT_UNKNOWN"
  | "SECURITY_DATA_UNAVAILABLE"
  | "SUSPICIOUS_REPORTS"
  | "HOLDERS_PARTIAL";

export interface BasketReason {
  code: BasketReasonCode;
  /** Plain-language explanation, safe to show in the UI. */
  message: string;
  actual: number | string | null;
  limit: number | string | null;
}

export interface BasketMetrics {
  liquidityUsd: number | null;
  poolAgeHours: number | null;
  top10HolderPct: number | null;
  /** Which source produced the concentration figure. */
  top10Source: "top_holders" | "token_info" | null;
  holdersCount: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  isHoneypot: HoneypotStatus;
  suspiciousReports: number | null;
  gtScore: number | null;
}

export interface BasketVerdict {
  mint: string;
  symbol: string | null;
  name: string | null;
  poolAddress: string;
  dexId: string | null;
  sources: CandidateSource[];
  passed: boolean;
  failures: BasketReason[];
  warnings: BasketReason[];
  metrics: BasketMetrics;
  provenance: {
    tokenInfoFetchedAt: string | null;
    poolsFetchedAt: string | null;
    holdersFetchedAt: string | null;
  };
}

/** Data gathered for one token before the checks run. */
export interface CandidateToken {
  mint: string;
  sources: CandidateSource[];
  /** Deepest pool found for this token. */
  pool: NormalizedPool;
  /** All pools returned for the token, deepest first. */
  pools: NormalizedPool[];
  tokenInfo: NormalizedTokenInfo | null;
  infoError: string | null;
  holders: NormalizedTopHolders | null;
  holdersError: string | null;
  tokenInfoFetchedAt?: string | null;
  poolsFetchedAt?: string | null;
  holdersFetchedAt?: string | null;
}

export interface BasketReport {
  generatedAt: string;
  network: string;
  config: BasketConfig;
  admitted: BasketVerdict[];
  rejected: BasketVerdict[];
  candidates: BasketVerdict[];
  targetMet: boolean;
  discovery: Array<{
    source: CandidateSource;
    pools: number;
    used: number;
    error: string | null;
  }>;
  notes: string[];
  apiCalls: number;
}

/** The subset of CoingeckoClient the builder needs; lets tests pass a stub. */
export interface BasketDataClient {
  getNewPools(
    params: { page?: number; include?: Array<"base_token" | "quote_token" | "dex"> },
    options?: CallOptions,
  ): Promise<Result<PoolsListResponse>>;
  getTrendingPools(
    params: {
      page?: number;
      duration?: "5m" | "1h" | "6h" | "24h";
      include?: Array<"base_token" | "quote_token" | "dex">;
    },
    options?: CallOptions,
  ): Promise<Result<PoolsListResponse>>;
  getMegafilterPools(
    params: {
      page?: number;
      sort?: "h24_trending";
      include?: Array<"base_token" | "quote_token" | "dex">;
    },
    options?: CallOptions,
  ): Promise<Result<PoolsListResponse>>;
  getTokenInfo(
    params: { address: string },
    options?: CallOptions,
  ): Promise<Result<TokenInfoResponse>>;
  getTokenTopPools(
    params: { address: string; include?: Array<"base_token" | "quote_token" | "dex"> },
    options?: CallOptions,
  ): Promise<Result<PoolsListResponse>>;
  getTopHolders(
    params: { address: string; holders?: number | "max"; includePnlDetails?: boolean },
    options?: CallOptions,
  ): Promise<Result<TopHoldersResponse>>;
}

/**
 * Concentration from an explicit holder list, ignoring pool and burn addresses.
 * Returns null when the result would not really be a top-10 figure (for
 * example when an excluded address eats one of the returned slots), so callers
 * fall back to the token-info number instead of understating risk.
 */
export function adjustedTop10Pct(
  holders: NormalizedHolder[],
  options: { excluded: ReadonlySet<string>; count?: number },
): { pct: number | null; used: number; excluded: string[]; complete: boolean } {
  const count = options.count ?? 10;
  const sorted = [...holders].sort((a, b) => a.rank - b.rank);
  const excluded: string[] = [];
  const kept: NormalizedHolder[] = [];

  for (const holder of sorted) {
    if (options.excluded.has(holder.address)) {
      excluded.push(holder.address);
      continue;
    }
    if (kept.length < count) kept.push(holder);
  }

  if (kept.length < count) {
    return { pct: null, used: kept.length, excluded, complete: false };
  }
  if (kept.some((holder) => holder.percentage === null)) {
    return { pct: null, used: kept.length, excluded, complete: false };
  }
  const pct = kept.reduce((total, holder) => total + (holder.percentage ?? 0), 0);
  return { pct, used: kept.length, excluded, complete: true };
}

function reason(
  code: BasketReasonCode,
  message: string,
  actual: number | string | null,
  limit: number | string | null,
): BasketReason {
  return { code, message, actual, limit };
}

function poolAgeHours(pool: NormalizedPool, now: number): number | null {
  if (pool.createdAt) {
    const created = Date.parse(pool.createdAt);
    if (!Number.isNaN(created)) return Math.max(0, (now - created) / (60 * 60 * 1000));
  }
  return pool.ageHours;
}

/**
 * Pure check of one prepared candidate against the basket rules.
 * Every failure is collected, not just the first, so the UI can explain
 * exactly which thresholds a token missed.
 */
export function evaluateCandidate(
  candidate: CandidateToken,
  config: BasketConfig = DEFAULT_BASKET_CONFIG,
  options: { now?: number } = {},
): BasketVerdict {
  const now = options.now ?? Date.now();
  const failures: BasketReason[] = [];
  const warnings: BasketReason[] = [];
  const { pool, tokenInfo, holders } = candidate;

  const liquidityUsd = pool.reserveUsd;
  if (liquidityUsd === null) {
    failures.push(
      reason("LOW_LIQUIDITY", "Pool liquidity is unavailable, so risk cannot be sized.", null, config.minLiquidityUsd),
    );
  } else if (liquidityUsd < config.minLiquidityUsd) {
    failures.push(
      reason(
        "LOW_LIQUIDITY",
        `Pool holds ${formatUsd(liquidityUsd)}; the minimum is ${formatUsd(config.minLiquidityUsd)}.`,
        liquidityUsd,
        config.minLiquidityUsd,
      ),
    );
  }

  const ageHours = poolAgeHours(pool, now);
  if (ageHours === null) {
    failures.push(
      reason("POOL_AGE_UNKNOWN", "Pool age is unavailable, so the rug-history check cannot run.", null, config.minPoolAgeHours),
    );
  } else if (ageHours < config.minPoolAgeHours) {
    failures.push(
      reason(
        "POOL_TOO_NEW",
        `Pool is ${ageHours.toFixed(1)}h old; the minimum is ${config.minPoolAgeHours}h.`,
        Number(ageHours.toFixed(2)),
        config.minPoolAgeHours,
      ),
    );
  }

  if (!tokenInfo) {
    failures.push(
      reason(
        "SECURITY_DATA_UNAVAILABLE",
        `Coingecko token info could not be read${candidate.infoError ? `: ${candidate.infoError}` : "."}`,
        null,
        null,
      ),
    );
  } else {
    if (config.requireMintAuthorityRevoked) {
      if (tokenInfo.mintAuthorityActive === true) {
        failures.push(
          reason(
            "MINT_AUTHORITY_ACTIVE",
            "Mint authority is still active: the deployer can mint more supply.",
            "active",
            "revoked",
          ),
        );
      } else if (tokenInfo.mintAuthorityActive === null) {
        failures.push(
          reason("MINT_AUTHORITY_UNKNOWN", "Mint authority status is unknown.", "unknown", "revoked"),
        );
      }
    }

    if (config.requireFreezeAuthorityRevoked) {
      if (tokenInfo.freezeAuthorityActive === true) {
        failures.push(
          reason(
            "FREEZE_AUTHORITY_ACTIVE",
            "Freeze authority is still active: the deployer can freeze holders.",
            "active",
            "revoked",
          ),
        );
      } else if (tokenInfo.freezeAuthorityActive === null) {
        failures.push(
          reason("FREEZE_AUTHORITY_UNKNOWN", "Freeze authority status is unknown.", "unknown", "revoked"),
        );
      }
    }

    if (config.rejectHoneypot && tokenInfo.isHoneypot === "yes") {
      failures.push(
        reason("HONEYPOT", "Coingecko flags this token as a honeypot.", "yes", "no"),
      );
    } else if (tokenInfo.isHoneypot === "unknown" || tokenInfo.isHoneypot === null) {
      const message = "Honeypot status is unknown; Solana honeypot detection is not reliable.";
      if (config.rejectUnknownHoneypot) {
        failures.push(reason("HONEYPOT_UNKNOWN", message, tokenInfo.isHoneypot ?? "unknown", "no"));
      } else {
        warnings.push(reason("HONEYPOT_UNKNOWN", message, tokenInfo.isHoneypot ?? "unknown", "no"));
      }
    }
  }

  // Holder concentration: prefer the holder list so pool and burn addresses can
  // be removed, and fall back to Coingecko's top-10 figure when that is unsafe.
  let top10HolderPct: number | null = null;
  let top10Source: "top_holders" | "token_info" | null = null;

  const excluded = new Set<string>([
    ...(config.excludeKnownHolderAddresses ? config.knownBurnAddresses : []),
    ...(config.excludeKnownHolderAddresses ? candidate.pools.map((p) => p.poolAddress) : []),
  ]);

  if (config.excludeKnownHolderAddresses && holders && holders.holders.length > 0) {
    const adjusted = adjustedTop10Pct(holders.holders, { excluded, count: 10 });
    if (adjusted.complete && adjusted.pct !== null) {
      top10HolderPct = adjusted.pct;
      top10Source = "top_holders";
    } else if (holders.holders.length > 0) {
      warnings.push(
        reason(
          "HOLDERS_PARTIAL",
          "Holder list was incomplete after removing pool/burn addresses; using Coingecko's top-10 figure instead.",
          "top_holders",
          "token_info",
        ),
      );
    }
  }

  if (top10HolderPct === null && tokenInfo?.top10HolderPct != null) {
    top10HolderPct = tokenInfo.top10HolderPct;
    top10Source = "token_info";
  }

  if (top10HolderPct === null) {
    failures.push(
      reason(
        "TOP10_UNAVAILABLE",
        "Top-10 holder concentration is unavailable, so whale risk cannot be checked.",
        null,
        config.maxTop10HolderPct,
      ),
    );
  } else if (top10HolderPct > config.maxTop10HolderPct) {
    failures.push(
      reason(
        "TOP10_CONCENTRATION",
        `Top 10 hold ${top10HolderPct.toFixed(2)}% of supply; the maximum is ${config.maxTop10HolderPct}%.`,
        Number(top10HolderPct.toFixed(2)),
        config.maxTop10HolderPct,
      ),
    );
  }

  const suspicious = pool.suspiciousReports;
  if (config.maxSuspiciousReports !== null && suspicious !== null) {
    if (suspicious > config.maxSuspiciousReports) {
      failures.push(
        reason(
          "SUSPICIOUS_REPORTS",
          `${suspicious} community suspicious reports exceed the limit of ${config.maxSuspiciousReports}.`,
          suspicious,
          config.maxSuspiciousReports,
        ),
      );
    }
  } else if (suspicious !== null && suspicious > 0) {
    warnings.push(
      reason("SUSPICIOUS_REPORTS", `${suspicious} community suspicious report(s) on this pool.`, suspicious, 0),
    );
  }

  return {
    mint: candidate.mint,
    symbol: tokenInfo?.symbol ?? pool.baseToken.symbol ?? null,
    name: tokenInfo?.name ?? pool.baseToken.name ?? null,
    poolAddress: pool.poolAddress,
    dexId: pool.dexId,
    sources: candidate.sources,
    passed: failures.length === 0,
    failures,
    warnings,
    metrics: {
      liquidityUsd,
      poolAgeHours: ageHours === null ? null : Number(ageHours.toFixed(2)),
      top10HolderPct,
      top10Source,
      holdersCount: tokenInfo?.holdersCount ?? null,
      mintAuthorityActive: tokenInfo?.mintAuthorityActive ?? null,
      freezeAuthorityActive: tokenInfo?.freezeAuthorityActive ?? null,
      isHoneypot: tokenInfo?.isHoneypot ?? null,
      suspiciousReports: suspicious,
      gtScore: tokenInfo?.gtScore ?? null,
    },
    provenance: {
      tokenInfoFetchedAt: candidate.tokenInfoFetchedAt ?? null,
      poolsFetchedAt: candidate.poolsFetchedAt ?? null,
      holdersFetchedAt: candidate.holdersFetchedAt ?? null,
    },
  };
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

interface DiscoveredPool {
  pool: NormalizedPool;
  source: CandidateSource;
}

function mintOf(pool: NormalizedPool): string | null {
  return pool.baseToken.address;
}

function deeperOf(a: NormalizedPool, b: NormalizedPool): NormalizedPool {
  return (b.reserveUsd ?? -1) > (a.reserveUsd ?? -1) ? b : a;
}

/** Merges pools that point at the same token, keeping the deepest pool and all sources. */
export function mergeCandidates(discovered: DiscoveredPool[]): Array<{
  mint: string;
  sources: CandidateSource[];
  pool: NormalizedPool;
  pools: NormalizedPool[];
}> {
  const byMint = new Map<
    string,
    { sources: Set<CandidateSource>; pool: NormalizedPool; pools: NormalizedPool[] }
  >();

  for (const entry of discovered) {
    const mint = mintOf(entry.pool);
    if (!mint) continue;
    const existing = byMint.get(mint);
    if (!existing) {
      byMint.set(mint, { sources: new Set([entry.source]), pool: entry.pool, pools: [entry.pool] });
      continue;
    }
    existing.sources.add(entry.source);
    existing.pools.push(entry.pool);
    existing.pool = deeperOf(existing.pool, entry.pool);
  }

  return [...byMint.entries()]
    .map(([mint, value]) => ({
      mint,
      sources: [...value.sources],
      pool: value.pool,
      pools: value.pools,
    }))
    .sort((a, b) => (b.pool.reserveUsd ?? -1) - (a.pool.reserveUsd ?? -1));
}

const POOL_INCLUDE = ["base_token", "quote_token", "dex"] as const;

export interface BuildBasketOptions {
  client: BasketDataClient;
  config?: Partial<BasketConfig>;
  /** Injectable clock for tests. */
  now?: () => number;
  fresh?: boolean;
  network?: string;
  onProgress?: (event: { stage: string; message: string }) => void;
}

/**
 * Fetches candidates, prepares each token, and evaluates the rules.
 * Never throws because one token failed to load: that token is reported with a
 * rejection reason instead, and other sources keep working.
 */
export async function buildBasket(options: BuildBasketOptions): Promise<BasketReport> {
  const config: BasketConfig = { ...DEFAULT_BASKET_CONFIG, ...options.config };
  const network = options.network ?? SOLANA_NETWORK_ID;
  const now = options.now ?? Date.now;
  const fresh = options.fresh ?? false;
  const callOptions: CallOptions = { fresh };
  const notes: string[] = [];
  const discovery: BasketReport["discovery"] = [];
  let apiCalls = 0;

  const excludedMints = new Set(config.excludedMints.map((mint) => mint.toLowerCase()));

  const discovered: DiscoveredPool[] = [];
  for (const source of config.sources) {
    options.onProgress?.({ stage: "discover", message: `fetching ${source}` });
    try {
      let response: Result<PoolsListResponse>;
      if (source === "new_pools") {
        apiCalls += 1;
        response = await options.client.getNewPools(
          { page: 1, include: [...POOL_INCLUDE] },
          callOptions,
        );
      } else if (source === "trending_pools") {
        apiCalls += 1;
        response = await options.client.getTrendingPools(
          { page: 1, duration: "24h", include: [...POOL_INCLUDE] },
          callOptions,
        );
      } else {
        apiCalls += 1;
        response = await options.client.getMegafilterPools(
          { page: 1, sort: "h24_trending", include: [...POOL_INCLUDE] },
          callOptions,
        );
      }

      const pools = normalizePools(response.data, { now: now() });
      let used = 0;
      for (const pool of pools) {
        const mint = mintOf(pool);
        if (!mint) continue;
        if (excludedMints.has(mint.toLowerCase())) continue;
        discovered.push({ pool, source });
        used += 1;
      }
      discovery.push({ source, pools: pools.length, used, error: null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      discovery.push({ source, pools: 0, used: 0, error: message });
      notes.push(`${source} unavailable: ${message}`);
    }
  }

  const merged = mergeCandidates(discovered).slice(0, config.maxCandidates);
  if (merged.length === 0) {
    notes.push("No candidate pools were returned by any source.");
  }

  const verdicts: BasketVerdict[] = [];
  for (const [index, candidate] of merged.entries()) {
    options.onProgress?.({
      stage: "prepare",
      message: `${candidate.pool.baseToken.symbol ?? candidate.mint} (${index + 1}/${merged.length})`,
    });

    let tokenInfo: NormalizedTokenInfo | null = null;
    let infoError: string | null = null;
    let tokenInfoFetchedAt: string | null = null;
    try {
      apiCalls += 1;
      const info = await options.client.getTokenInfo({ address: candidate.mint }, callOptions);
      tokenInfo = normalizeTokenInfo(info.data);
      tokenInfoFetchedAt = info.provenance.fetchedAt;
    } catch (error) {
      infoError = error instanceof Error ? error.message : String(error);
    }

    let pools = candidate.pools;
    let poolsFetchedAt: string | null = null;
    try {
      apiCalls += 1;
      const response = await options.client.getTokenTopPools(
        { address: candidate.mint, include: [...POOL_INCLUDE] },
        callOptions,
      );
      const normalized = normalizePools(response.data, { now: now() });
      const forToken = normalized.filter(
        (pool) =>
          pool.baseToken.address === candidate.mint || pool.quoteToken.address === candidate.mint,
      );
      if (forToken.length > 0) pools = forToken;
      poolsFetchedAt = response.provenance.fetchedAt;
    } catch {
      // Keep the discovery pool; the liquidity/age checks still run on real data.
    }

    const bestPool = pools.reduce((best, pool) => deeperOf(best, pool), candidate.pool);

    let holders: NormalizedTopHolders | null = null;
    let holdersError: string | null = null;
    let holdersFetchedAt: string | null = null;
    if (config.excludeKnownHolderAddresses) {
      try {
        apiCalls += 1;
        const response = await options.client.getTopHolders(
          { address: candidate.mint, holders: 12 },
          callOptions,
        );
        holders = normalizeTopHolders(response.data);
        holdersFetchedAt = response.provenance.fetchedAt;
      } catch (error) {
        holdersError = error instanceof Error ? error.message : String(error);
      }
    }

    verdicts.push(
      evaluateCandidate(
        {
          mint: candidate.mint,
          sources: candidate.sources,
          pool: bestPool,
          pools,
          tokenInfo,
          infoError,
          holders,
          holdersError,
          tokenInfoFetchedAt,
          poolsFetchedAt,
          holdersFetchedAt,
        },
        config,
        { now: now() },
      ),
    );
  }

  verdicts.sort((a, b) => (b.metrics.liquidityUsd ?? -1) - (a.metrics.liquidityUsd ?? -1));

  const admitted = verdicts.filter((verdict) => verdict.passed);
  const rejected = verdicts.filter((verdict) => !verdict.passed);
  if (admitted.length < config.targetSize) {
    notes.push(
      `Only ${admitted.length} of ${config.targetSize} target tokens passed; widen the candidate list or relax a threshold.`,
    );
  }

  return {
    generatedAt: new Date(now()).toISOString(),
    network,
    config,
    admitted,
    rejected,
    candidates: verdicts,
    targetMet: admitted.length >= config.targetSize,
    discovery,
    notes,
    apiCalls,
  };
}
