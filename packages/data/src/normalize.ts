import type {
  Buckets,
  IncludedResource,
  OhlcvResponse,
  Pool,
  PoolsListResponse,
  SimpleTokenPriceResponse,
  TokenInfoAttributes,
  TokenInfoResponse,
  TopHolder,
  TopHoldersResponse,
} from "./types.js";

/**
 * Normalization layer. Coingecko sends numbers as strings and sometimes as null
 * or ""; this converts them to `number | null` and never invents a value.
 * Anything that cannot be parsed stays null so the UI can show "unavailable".
 */

export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "unknown") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function toInt(value: unknown): number | null {
  const numeric = toNumber(value);
  return numeric === null ? null : Math.trunc(numeric);
}

function toIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export interface NormalizedTokenRef {
  /** Coingecko-side id, e.g. `solana_<mint>`. */
  id: string | null;
  address: string | null;
  symbol: string | null;
  name: string | null;
}

export interface NormalizedPool {
  poolAddress: string;
  name: string;
  dexId: string | null;
  /** ISO timestamp of pool creation. */
  createdAt: string | null;
  /** Age in hours at normalization time; null when `pool_created_at` is missing. */
  ageHours: number | null;
  baseToken: NormalizedTokenRef;
  quoteToken: NormalizedTokenRef;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
  /** Total pool reserve in USD — this is the liquidity number the fill engine uses. */
  reserveUsd: number | null;
  volumeUsd: Partial<Record<Buckets, number | null>>;
  priceChangePct: Partial<Record<Buckets, number | null>>;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  suspiciousReports: number | null;
}

const BUCKETS: Buckets[] = ["m5", "m15", "m30", "h1", "h6", "h24"];

function bucketsOf<T>(
  source: Partial<Record<Buckets, T>> | undefined,
  convert: (value: T) => number | null,
): Partial<Record<Buckets, number | null>> {
  const out: Partial<Record<Buckets, number | null>> = {};
  if (!source) return out;
  for (const bucket of BUCKETS) {
    const value = source[bucket];
    if (value === undefined) continue;
    out[bucket] = convert(value);
  }
  return out;
}

function includedByType(pool: Pool, included: IncludedResource[] | undefined, type: "token" | "dex") {
  const index = new Map(included?.map((resource) => [resource.id, resource]) ?? []);
  if (type === "token") {
    const baseId = pool.relationships?.base_token?.data.id;
    const quoteId = pool.relationships?.quote_token?.data.id;
    return {
      base: baseId ? index.get(baseId) : undefined,
      quote: quoteId ? index.get(quoteId) : undefined,
    };
  }
  const dexId = pool.relationships?.dex?.data.id;
  return { dex: dexId ? index.get(dexId) : undefined };
}

export function normalizePool(
  pool: Pool,
  included: IncludedResource[] | undefined,
  options: { now?: number } = {},
): NormalizedPool {
  const now = options.now ?? Date.now();
  const attrs = pool.attributes;
  const tokens = includedByType(pool, included, "token");
  const { dex } = includedByType(pool, included, "dex");

  const baseAttrs = tokens.base && tokens.base.type === "token" ? tokens.base.attributes : null;
  const quoteAttrs = tokens.quote && tokens.quote.type === "token" ? tokens.quote.attributes : null;
  const dexAttrs = dex && dex.type === "dex" ? dex.attributes : null;

  const createdAt = toIso(attrs.pool_created_at);
  const ageHours =
    createdAt === null ? null : Math.max(0, (now - Date.parse(createdAt)) / (60 * 60 * 1000));

  return {
    poolAddress: attrs.address,
    name: attrs.name,
    dexId: pool.relationships?.dex?.data.id ?? null,
    createdAt,
    ageHours,
    baseToken: {
      id: pool.relationships?.base_token?.data.id ?? null,
      address: baseAttrs?.address ?? null,
      symbol: baseAttrs?.symbol ?? null,
      name: baseAttrs?.name ?? null,
    },
    quoteToken: {
      id: pool.relationships?.quote_token?.data.id ?? null,
      address: quoteAttrs?.address ?? null,
      symbol: quoteAttrs?.symbol ?? null,
      name: quoteAttrs?.name ?? null,
    },
    baseTokenPriceUsd: toNumber(attrs.base_token_price_usd),
    quoteTokenPriceUsd: toNumber(attrs.quote_token_price_usd),
    reserveUsd: toNumber(attrs.reserve_in_usd),
    volumeUsd: bucketsOf(attrs.volume_usd, toNumber),
    priceChangePct: bucketsOf(attrs.price_change_percentage, toNumber),
    fdvUsd: toNumber(attrs.fdv_usd),
    marketCapUsd: toNumber(attrs.market_cap_usd),
    suspiciousReports: toInt(attrs.community_sus_report),
  };
}

export function normalizePools(
  response: PoolsListResponse,
  options: { now?: number } = {},
): NormalizedPool[] {
  const now = options.now ?? Date.now();
  return response.data.map((pool) => normalizePool(pool, response.included, { now }));
}

export type HoneypotStatus = "yes" | "no" | "unknown" | null;

export interface NormalizedTokenInfo {
  mint: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingeckoCoinId: string | null;
  /** true when the mint authority is still active (the deployer can mint more). */
  mintAuthorityActive: boolean | null;
  /** true when the freeze authority is still active (the deployer can freeze holders). */
  freezeAuthorityActive: boolean | null;
  isHoneypot: HoneypotStatus;
  holdersCount: number | null;
  /** Share of supply held by the top 10 addresses, in percent. */
  top10HolderPct: number | null;
  holdersLastUpdated: string | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  categories: string[];
  launchpadCompleted: boolean | null;
  developerHoldingPct: number | null;
  /** Raw Coingecko attributes, kept for fields this project does not read yet. */
  raw?: TokenInfoAttributes;
}

function authorityActive(value: unknown): boolean | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "yes") return true;
  if (normalized === "no") return false;
  return null;
}

function honeypotStatus(value: unknown): HoneypotStatus {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "yes" || normalized === "no" || normalized === "unknown") return normalized;
  return null;
}

export function normalizeTokenInfo(response: TokenInfoResponse): NormalizedTokenInfo {
  const attrs = response.data.attributes;
  return {
    mint: attrs.address,
    name: attrs.name ?? null,
    symbol: attrs.symbol ?? null,
    decimals: toInt(attrs.decimals),
    coingeckoCoinId: attrs.coingecko_coin_id ?? null,
    mintAuthorityActive: authorityActive(attrs.mint_authority),
    freezeAuthorityActive: authorityActive(attrs.freeze_authority),
    isHoneypot: honeypotStatus(attrs.is_honeypot),
    holdersCount: toInt(attrs.holders?.count),
    top10HolderPct: toNumber(attrs.holders?.distribution_percentage?.top_10),
    holdersLastUpdated: toIso(attrs.holders?.last_updated),
    gtScore: toNumber(attrs.gt_score),
    gtVerified: typeof attrs.gt_verified === "boolean" ? attrs.gt_verified : null,
    categories: Array.isArray(attrs.categories) ? attrs.categories : [],
    launchpadCompleted:
      typeof attrs.launchpad_details?.completed === "boolean"
        ? attrs.launchpad_details.completed
        : null,
    developerHoldingPct: toNumber(attrs.developer_holding_percentage),
    raw: attrs,
  };
}

export interface NormalizedHolder {
  rank: number;
  address: string;
  label: string | null;
  amount: number | null;
  /** Percent of total supply. */
  percentage: number | null;
  valueUsd: number | null;
  explorerUrl: string | null;
}

function normalizeHolder(holder: TopHolder): NormalizedHolder {
  return {
    rank: holder.rank,
    address: holder.address,
    label: holder.label ?? null,
    amount: toNumber(holder.amount),
    percentage: toNumber(holder.percentage),
    valueUsd: toNumber(holder.value),
    explorerUrl: holder.explorer_url ?? null,
  };
}

export interface NormalizedTopHolders {
  lastUpdatedAt: string | null;
  holders: NormalizedHolder[];
  /** Sum of the returned holders' percentages; null unless at least one parsed. */
  topHoldersPct: number | null;
}

export function normalizeTopHolders(response: TopHoldersResponse): NormalizedTopHolders {
  const attributes = response?.data?.attributes;
  const holders = (attributes?.holders ?? []).map(normalizeHolder);
  const known = holders.map((holder) => holder.percentage).filter((pct): pct is number => pct !== null);
  const topHoldersPct =
    known.length === 0 ? null : known.reduce((total, pct) => total + pct, 0);
  return {
    lastUpdatedAt: toIso(attributes?.last_updated_at),
    holders,
    topHoldersPct,
  };
}

export interface NormalizedTokenPrice {
  mint: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  h24VolumeUsd: number | null;
  h24ChangePct: number | null;
  totalReserveUsd: number | null;
  /** Epoch seconds of the last trade, when Coingecko returns it. */
  lastTradeAt: string | null;
}

export function normalizeTokenPrice(
  response: SimpleTokenPriceResponse,
  mint: string,
): NormalizedTokenPrice {
  const attrs = response.data.attributes;
  const lastTradeSeconds = toNumber(attrs.last_trade_timestamp?.[mint]);
  return {
    mint,
    priceUsd: toNumber(attrs.token_prices?.[mint]),
    marketCapUsd: toNumber(attrs.market_cap_usd?.[mint]),
    h24VolumeUsd: toNumber(attrs.h24_volume_usd?.[mint]),
    h24ChangePct: toNumber(attrs.h24_price_change_percentage?.[mint]),
    totalReserveUsd: toNumber(attrs.total_reserve_in_usd?.[mint]),
    lastTradeAt:
      lastTradeSeconds === null ? null : new Date(lastTradeSeconds * 1000).toISOString(),
  };
}

export interface OhlcvCandle {
  /** Epoch seconds of the candle open. */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface NormalizedOhlcv {
  base: { name: string; symbol: string; address: string } | null;
  quote: { name: string; symbol: string; address: string } | null;
  /** Oldest candle first. */
  candles: OhlcvCandle[];
  /** Rows Coingecko returned that were not 6 finite numbers. */
  dropped: number;
}

export function normalizeOhlcv(response: OhlcvResponse): NormalizedOhlcv {
  const candles: OhlcvCandle[] = [];
  let dropped = 0;
  for (const row of response.data.attributes.ohlcv_list ?? []) {
    if (!Array.isArray(row) || row.length < 6) {
      dropped += 1;
      continue;
    }
    const [timestamp, open, high, low, close, volume] = row as number[];
    if (
      !Number.isFinite(timestamp) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume)
    ) {
      dropped += 1;
      continue;
    }
    candles.push({
      timestamp: timestamp as number,
      open: open as number,
      high: high as number,
      low: low as number,
      close: close as number,
      volume: volume as number,
    });
  }
  candles.sort((a, b) => a.timestamp - b.timestamp);

  const base = response.meta?.base;
  const quote = response.meta?.quote;
  return {
    base: base ? { name: base.name, symbol: base.symbol, address: base.address } : null,
    quote: quote ? { name: quote.name, symbol: quote.symbol, address: quote.address } : null,
    candles,
    dropped,
  };
}
