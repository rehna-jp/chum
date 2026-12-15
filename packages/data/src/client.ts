import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { FileCache, MemoryCache, TieredCache, type Cache } from "./cache.js";
import { SOLANA_NETWORK_ID } from "./constants.js";
import { MissingApiKeyError } from "./errors.js";
import { DEFAULT_BASE_URL, HttpTransport, buildUrl, type FetchLike, type QueryValue, type RetryEvent } from "./http.js";
import type {
  ApiUsageResponse,
  NetworksResponse,
  OhlcvResponse,
  PingResponse,
  PoolsListResponse,
  Provenance,
  Result,
  SimpleTokenPriceResponse,
  TokenInfoResponse,
  TopHoldersResponse,
} from "./types.js";

/**
 * Endpoint paths verified against the Coingecko Docs MCP (OpenAPI spec
 * pro-api.json) on 2026-12-12. Base URL: https://pro-api.coingecko.com/api/v3
 *
 * Do not edit these from memory — re-check https://docs.coingecko.com/mcp first.
 */
export const ENDPOINTS = {
  ping: "/ping",
  usage: "/key",
  networks: "/onchain/networks",
  newPools: "/onchain/networks/{network}/new_pools",
  trendingPools: "/onchain/networks/{network}/trending_pools",
  megafilterPools: "/onchain/pools/megafilter",
  tokenInfo: "/onchain/networks/{network}/tokens/{address}/info",
  topHolders: "/onchain/networks/{network}/tokens/{address}/top_holders",
  tokenTopPools: "/onchain/networks/{network}/tokens/{token_address}/pools",
  tokenPrice: "/onchain/simple/networks/{network}/token_price/{addresses}",
  poolOhlcv: "/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}",
} as const;

export type OhlcvTimeframe = "day" | "hour" | "minute" | "second";
export type PoolSort = "h24_volume_usd_liquidity_desc" | "h24_tx_count_desc" | "h24_volume_usd_desc";

export interface CacheTtlConfig {
  newPoolsMs: number;
  trendingPoolsMs: number;
  megafilterPoolsMs: number;
  tokenInfoMs: number;
  topHoldersMs: number;
  tokenTopPoolsMs: number;
  tokenPriceMs: number;
  poolOhlcvMs: number;
  networksMs: number;
}

export const DEFAULT_TTL: CacheTtlConfig = {
  newPoolsMs: 30_000,
  trendingPoolsMs: 60_000,
  megafilterPoolsMs: 60_000,
  tokenInfoMs: 5 * 60_000,
  topHoldersMs: 5 * 60_000,
  tokenTopPoolsMs: 60_000,
  tokenPriceMs: 15_000,
  poolOhlcvMs: 30_000,
  networksMs: 24 * 60 * 60_000,
};

export interface CoingeckoClientOptions {
  /** Defaults to `process.env.COINGECKO_API_KEY`. */
  apiKey?: string;
  baseUrl?: string;
  cache?: Cache;
  /** Set false to keep everything in memory only (handy for tests). */
  useDiskCache?: boolean;
  cacheDir?: string;
  ttl?: Partial<CacheTtlConfig>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  minIntervalMs?: number;
  onRetry?: (event: RetryEvent) => void;
  /** Injectable clock for tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface CallOptions {
  /** Bypass the cache for this call (still refreshes it). */
  fresh?: boolean;
  /** Override the endpoint's cache TTL for this call, e.g. a live poll interval. */
  ttlMs?: number;
  signal?: AbortSignal | undefined;
}

const REPO_ROOT = `${resolve(dirname(fileURLToPath(import.meta.url)), "../../..")}${sep}`;

export function defaultCacheDir(): string {
  return process.env["COINGECKO_CACHE_DIR"] ?? `${REPO_ROOT}.cache/coingecko`;
}

function assertSegment(name: string, value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.includes("/") || trimmed.includes("?") || trimmed.includes("#")) {
    throw new Error(`Invalid ${name}: ${JSON.stringify(value)}`);
  }
  return encodeURIComponent(trimmed);
}

function cacheKeyOf(path: string, query: Record<string, QueryValue>): string {
  const entries = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${String(value)}`);
  return entries.length === 0 ? path : `${path}?${entries.join("&")}`;
}

/**
 * Typed Coingecko Pro client for the Solana onchain endpoints.
 *
 * Every method returns `{ data, provenance }`. Provenance carries the endpoint,
 * the timestamp of the original fetch and whether the value came from cache, so
 * the UI can label cached data honestly (see AGENTS.md rule 2).
 */
export class CoingeckoClient {
  readonly transport: HttpTransport;
  readonly cache: Cache;
  readonly #ttl: CacheTtlConfig;
  readonly #now: () => number;
  readonly #inflight = new Map<string, Promise<Result<unknown>>>();

  constructor(options: CoingeckoClientOptions = {}) {
    const apiKey = options.apiKey ?? process.env["COINGECKO_API_KEY"];
    if (!apiKey || apiKey.trim().length === 0) throw new MissingApiKeyError();

    this.#ttl = { ...DEFAULT_TTL, ...options.ttl };
    this.#now = options.now ?? Date.now;
    this.transport = new HttpTransport({
      apiKey,
      baseUrl: options.baseUrl ?? process.env["COINGECKO_BASE_URL"] ?? DEFAULT_BASE_URL,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
      ...(options.baseRetryDelayMs === undefined ? {} : { baseRetryDelayMs: options.baseRetryDelayMs }),
      ...(options.maxRetryDelayMs === undefined ? {} : { maxRetryDelayMs: options.maxRetryDelayMs }),
      ...(options.minIntervalMs === undefined ? {} : { minIntervalMs: options.minIntervalMs }),
      ...(options.onRetry === undefined ? {} : { onRetry: options.onRetry }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    });

    if (options.cache) {
      this.cache = options.cache;
    } else if (options.useDiskCache === false) {
      this.cache = new MemoryCache();
    } else {
      this.cache = new TieredCache([
        new MemoryCache(),
        new FileCache(options.cacheDir ?? defaultCacheDir()),
      ]);
    }
  }

  /** HTTP requests actually sent: retries included, cache hits excluded. */
  get requestCount(): number {
    return this.transport.requestCount;
  }

  async #call<T>(
    endpoint: string,
    path: string,
    query: Record<string, QueryValue>,
    ttlMs: number,
    options: CallOptions = {},
  ): Promise<Result<T>> {
    const key = `${endpoint}|${cacheKeyOf(path, query)}`;
    const effectiveTtlMs = options.ttlMs ?? ttlMs;

    if (!options.fresh) {
      const hit = await this.cache.get<T>(key);
      if (hit) return this.#result(endpoint, path, query, hit.value, hit.fetchedAt, true);
    }

    // Collapse concurrent identical requests into one HTTP call.
    const existing = this.#inflight.get(key);
    if (existing) return (await existing) as Result<T>;

    const pending = (async (): Promise<Result<T>> => {
      const { body, fetchedAt, url } = await this.transport.request<T>(path, query, {
        signal: options.signal,
      });
      if (effectiveTtlMs > 0) {
        await this.cache.set(key, {
          value: body,
          fetchedAt,
          expiresAt: fetchedAt + effectiveTtlMs,
        });
      }
      return {
        data: body,
        provenance: {
          source: "coingecko",
          endpoint,
          url,
          cached: false,
          fetchedAt: new Date(fetchedAt).toISOString(),
          cacheAgeMs: 0,
        },
      };
    })();

    this.#inflight.set(key, pending as Promise<Result<unknown>>);
    try {
      return await pending;
    } finally {
      this.#inflight.delete(key);
    }
  }

  #result<T>(
    endpoint: string,
    path: string,
    query: Record<string, QueryValue>,
    data: T,
    fetchedAt: number,
    cached: boolean,
  ): Result<T> {
    return {
      data,
      provenance: {
        source: "coingecko",
        endpoint,
        url: buildUrl(this.transport.baseUrl, path, query),
        cached,
        fetchedAt: new Date(fetchedAt).toISOString(),
        cacheAgeMs: Math.max(0, this.#now() - fetchedAt),
      },
    };
  }

  /** `GET /ping` — cheap way to prove the key works. Never cached. */
  async ping(options: CallOptions = {}): Promise<Result<PingResponse>> {
    return this.#call<PingResponse>(ENDPOINTS.ping, ENDPOINTS.ping, {}, 0, options);
  }

  /** `GET /key` — plan, rate limit and remaining monthly credits. Never cached. */
  async usage(options: CallOptions = {}): Promise<Result<ApiUsageResponse>> {
    return this.#call<ApiUsageResponse>(ENDPOINTS.usage, ENDPOINTS.usage, {}, 0, options);
  }

  /** `GET /onchain/networks` — network ids, including `solana`. */
  async getNetworks(options: CallOptions = {}): Promise<Result<NetworksResponse>> {
    return this.#call<NetworksResponse>(ENDPOINTS.networks, ENDPOINTS.networks, {}, this.#ttl.networksMs, options);
  }

  /** `GET /onchain/networks/{network}/new_pools` */
  async getNewPools(
    params: {
      network?: string;
      page?: number;
      include?: Array<"base_token" | "quote_token" | "dex">;
      includeGtCommunityData?: boolean;
    } = {},
    options: CallOptions = {},
  ): Promise<Result<PoolsListResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const path = ENDPOINTS.newPools.replace("{network}", network);
    return this.#call<PoolsListResponse>(
      ENDPOINTS.newPools,
      path,
      {
        page: params.page,
        include: params.include?.join(","),
        include_gt_community_data: params.includeGtCommunityData,
      },
      this.#ttl.newPoolsMs,
      options,
    );
  }

  /** `GET /onchain/networks/{network}/trending_pools` */
  async getTrendingPools(
    params: {
      network?: string;
      page?: number;
      duration?: "5m" | "1h" | "6h" | "24h";
      include?: Array<"base_token" | "quote_token" | "dex">;
      includeGtCommunityData?: boolean;
    } = {},
    options: CallOptions = {},
  ): Promise<Result<PoolsListResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const path = ENDPOINTS.trendingPools.replace("{network}", network);
    return this.#call<PoolsListResponse>(
      ENDPOINTS.trendingPools,
      path,
      {
        page: params.page,
        duration: params.duration,
        include: params.include?.join(","),
        include_gt_community_data: params.includeGtCommunityData,
      },
      this.#ttl.trendingPoolsMs,
      options,
    );
  }

  /**
   * `GET /onchain/pools/megafilter` — cross-network pool screener.
   * Filters are applied server-side, so use them to narrow before paying for
   * per-token calls. Available on plans that include the onchain megafilter.
   */
  async getMegafilterPools(
    params: {
      networks?: string | string[];
      page?: number;
      sort?:
        | "m5_trending"
        | "h1_trending"
        | "h6_trending"
        | "h24_trending"
        | "h24_volume_usd_desc"
        | "h24_volume_usd_asc"
        | "reserve_in_usd_desc"
        | "reserve_in_usd_asc"
        | "pool_created_at_desc"
        | "fdv_usd_desc"
        | "fdv_usd_asc";
      reserveInUsdMin?: number;
      reserveInUsdMax?: number;
      poolCreatedHourMin?: number;
      poolCreatedHourMax?: number;
      h24VolumeUsdMin?: number;
      top10HoldersPercentageMax?: number;
      holderCountMin?: number;
      checks?: Array<"no_honeypot" | "good_gt_score" | "on_coingecko" | "has_social">;
      includeUnknownHoneypotTokens?: boolean;
      include?: Array<"base_token" | "quote_token" | "dex">;
    } = {},
    options: CallOptions = {},
  ): Promise<Result<PoolsListResponse>> {
    const networks = Array.isArray(params.networks)
      ? params.networks.join(",")
      : (params.networks ?? SOLANA_NETWORK_ID);
    return this.#call<PoolsListResponse>(
      ENDPOINTS.megafilterPools,
      ENDPOINTS.megafilterPools,
      {
        networks,
        page: params.page,
        sort: params.sort,
        reserve_in_usd_min: params.reserveInUsdMin,
        reserve_in_usd_max: params.reserveInUsdMax,
        pool_created_hour_min: params.poolCreatedHourMin,
        pool_created_hour_max: params.poolCreatedHourMax,
        h24_volume_usd_min: params.h24VolumeUsdMin,
        top_10_holders_percentage_max: params.top10HoldersPercentageMax,
        holder_count_min: params.holderCountMin,
        checks: params.checks?.join(","),
        include_unknown_honeypot_tokens: params.includeUnknownHoneypotTokens,
        include: params.include?.join(","),
      },
      this.#ttl.megafilterPoolsMs,
      options,
    );
  }

  /** `GET /onchain/networks/{network}/tokens/{address}/info` — includes security fields. */
  async getTokenInfo(
    params: { address: string; network?: string },
    options: CallOptions = {},
  ): Promise<Result<TokenInfoResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const address = assertSegment("address", params.address);
    const path = ENDPOINTS.tokenInfo.replace("{network}", network).replace("{address}", address);
    return this.#call<TokenInfoResponse>(
      ENDPOINTS.tokenInfo,
      path,
      {},
      this.#ttl.tokenInfoMs,
      options,
    );
  }

  /** `GET /onchain/networks/{network}/tokens/{address}/top_holders` */
  async getTopHolders(
    params: {
      address: string;
      network?: string;
      holders?: number | "max";
      includePnlDetails?: boolean;
    },
    options: CallOptions = {},
  ): Promise<Result<TopHoldersResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const address = assertSegment("address", params.address);
    const path = ENDPOINTS.topHolders.replace("{network}", network).replace("{address}", address);
    return this.#call<TopHoldersResponse>(
      ENDPOINTS.topHolders,
      path,
      { holders: params.holders, include_pnl_details: params.includePnlDetails },
      this.#ttl.topHoldersMs,
      options,
    );
  }

  /** `GET /onchain/networks/{network}/tokens/{token_address}/pools` */
  async getTokenTopPools(
    params: {
      address: string;
      network?: string;
      page?: number;
      sort?: PoolSort;
      includeInactiveSource?: boolean;
      include?: Array<"base_token" | "quote_token" | "dex">;
      includeGtCommunityData?: boolean;
    },
    options: CallOptions = {},
  ): Promise<Result<PoolsListResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const address = assertSegment("address", params.address);
    const path = ENDPOINTS.tokenTopPools
      .replace("{network}", network)
      .replace("{token_address}", address);
    return this.#call<PoolsListResponse>(
      ENDPOINTS.tokenTopPools,
      path,
      {
        page: params.page,
        sort: params.sort,
        include_inactive_source: params.includeInactiveSource,
        include: params.include?.join(","),
        include_gt_community_data: params.includeGtCommunityData,
      },
      this.#ttl.tokenTopPoolsMs,
      options,
    );
  }

  /** `GET /onchain/simple/networks/{network}/token_price/{addresses}` */
  async getTokenPrice(
    params: {
      addresses: string | string[];
      network?: string;
      includeMarketCap?: boolean;
      mcapFdvFallback?: boolean;
      include24hrVol?: boolean;
      include24hrPriceChange?: boolean;
      includeTotalReserveInUsd?: boolean;
      includeInactiveSource?: boolean;
    },
    options: CallOptions = {},
  ): Promise<Result<SimpleTokenPriceResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const addresses = (Array.isArray(params.addresses) ? params.addresses : [params.addresses])
      .map((address) => address.trim())
      .filter((address) => address.length > 0);
    if (addresses.length === 0) throw new Error("getTokenPrice requires at least one address");
    const path = ENDPOINTS.tokenPrice
      .replace("{network}", network)
      .replace("{addresses}", addresses.map((address) => assertSegment("address", address)).join(","));

    return this.#call<SimpleTokenPriceResponse>(
      ENDPOINTS.tokenPrice,
      path,
      {
        include_market_cap: params.includeMarketCap,
        mcap_fdv_fallback: params.mcapFdvFallback,
        include_24hr_vol: params.include24hrVol,
        include_24hr_price_change: params.include24hrPriceChange,
        include_total_reserve_in_usd: params.includeTotalReserveInUsd,
        include_inactive_source: params.includeInactiveSource,
      },
      this.#ttl.tokenPriceMs,
      options,
    );
  }

  /** `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}` */
  async getPoolOhlcv(
    params: {
      poolAddress: string;
      network?: string;
      timeframe: OhlcvTimeframe;
      /** minute: 1|5|15, hour: 1|4|12, day: 1, second: 1|15|30 */
      aggregate?: number;
      limit?: number;
      beforeTimestamp?: number;
      currency?: "usd" | "token";
      token?: string;
      includeEmptyIntervals?: boolean;
    },
    options: CallOptions = {},
  ): Promise<Result<OhlcvResponse>> {
    const network = assertSegment("network", params.network ?? SOLANA_NETWORK_ID);
    const pool = assertSegment("pool_address", params.poolAddress);
    const path = ENDPOINTS.poolOhlcv
      .replace("{network}", network)
      .replace("{pool_address}", pool)
      .replace("{timeframe}", params.timeframe);
    return this.#call<OhlcvResponse>(
      ENDPOINTS.poolOhlcv,
      path,
      {
        aggregate: params.aggregate,
        limit: params.limit,
        before_timestamp: params.beforeTimestamp,
        currency: params.currency,
        token: params.token,
        include_empty_intervals: params.includeEmptyIntervals,
      },
      this.#ttl.poolOhlcvMs,
      options,
    );
  }
}

/** Provenance for data that is cached in the repo (Replay scenarios). */
export function cachedProvenance(init: {
  endpoint: string;
  fetchedAt: string;
  sourceLabel: string;
}): Provenance {
  return {
    source: "coingecko",
    endpoint: init.endpoint,
    url: init.sourceLabel,
    cached: true,
    fetchedAt: init.fetchedAt,
    cacheAgeMs: Math.max(0, Date.now() - Date.parse(init.fetchedAt)),
  };
}
