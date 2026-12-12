/**
 * Raw Coingecko Pro API response shapes for the onchain endpoints this project
 * uses. Verified against https://docs.coingecko.com/mcp on 2026-12-12
 * (OpenAPI spec: /openapi/openapi-specs/pro-api.json).
 *
 * Coingecko returns most numeric values as strings. They stay strings here on
 * purpose: normalization decides whether a value is usable, and nothing is ever
 * silently defaulted to zero.
 */

/** Envelope Coingecko uses for single-resource responses. */
export interface CoingeckoEnvelope<T> {
  data: T;
}

/** Envelope Coingecko uses for list responses, with optional sideloaded tokens/dexes. */
export interface CoingeckoListEnvelope<T> {
  data: T[];
  included?: IncludedResource[];
}

export interface ResourceRef {
  data: {
    id: string;
    type: string;
  };
}

/** Side-loaded token or dex, present when `include=base_token,quote_token,dex` is passed. */
export type IncludedResource =
  | {
      id: string;
      type: "token";
      attributes: {
        address: string;
        name: string;
        symbol: string;
        decimals: number;
        image_url: string | null;
        coingecko_coin_id: string | null;
      };
    }
  | {
      id: string;
      type: "dex";
      attributes: {
        name: string;
      };
    };

/** `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}` */
export interface OhlcvResponse {
  data: {
    id: string;
    type: string;
    attributes: {
      /** Arrays of [timestamp, open, high, low, close, volume], newest candle first. */
      ohlcv_list: number[][];
    };
  };
  meta: {
    base: TokenMeta;
    quote: TokenMeta;
  };
}

export interface TokenMeta {
  name: string;
  symbol: string;
  coingecko_coin_id: string | null;
  address: string;
}

/** Numeric buckets used by pool volume / price change / transaction counts. */
export type Buckets = "m5" | "m15" | "m30" | "h1" | "h6" | "h24";

export interface PoolAttributes {
  base_token_price_usd: string;
  base_token_price_native_currency?: string;
  quote_token_price_usd?: string;
  quote_token_price_native_currency?: string;
  base_token_price_quote_token?: string;
  quote_token_price_base_token?: string;
  address: string;
  name: string;
  pool_created_at?: string;
  /** Only present on token-scoped pool endpoints, where the token is the base. */
  token_price_usd?: string;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  price_change_percentage?: Partial<Record<Buckets, string>>;
  transactions?: Partial<
    Record<Buckets, { buys: number; sells: number; buyers: number; sellers: number }>
  >;
  volume_usd?: Partial<Record<Buckets, string>>;
  reserve_in_usd?: string | null;
  sentiment_vote_positive_percentage?: number;
  sentiment_vote_negative_percentage?: number;
  community_sus_report?: number;
  [key: string]: unknown;
}

export interface Pool {
  id: string;
  type: string;
  attributes: PoolAttributes;
  relationships?: {
    base_token?: ResourceRef;
    quote_token?: ResourceRef;
    dex?: ResourceRef;
  };
}

/** `GET /onchain/networks/{network}/new_pools` and `.../tokens/{token_address}/pools` */
export type PoolsListResponse = CoingeckoListEnvelope<Pool>;

export interface TokenInfoAttributes {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  image_url?: string | null;
  image?: { thumb?: string; small?: string; large?: string } | null;
  banner_image_url?: string | null;
  coingecko_coin_id?: string | null;
  websites?: string[];
  discord_url?: string | null;
  farcaster_url?: string | null;
  zora_url?: string | null;
  telegram_handle?: string | null;
  twitter_handle?: string | null;
  description?: string | null;
  gt_score?: number | null;
  gt_score_details?: {
    pool?: number;
    transaction?: number;
    creation?: number;
    info?: number;
    holders?: number;
  } | null;
  gt_verified?: boolean | null;
  categories?: string[];
  gt_category_ids?: string[];
  holders?: {
    count: number;
    distribution_percentage?: {
      top_10?: string;
      "11_20"?: string;
      "21_40"?: string;
      rest?: string;
    };
    last_updated?: string;
  } | null;
  /** "yes" when the authority is still active, "no" when revoked, null when unknown. */
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: string | null;
  is_nsfw?: boolean | null;
  developer_address?: string | null;
  developer_holding_percentage?: string | null;
  launchpad_details?: {
    graduation_percentage?: number | null;
    completed?: boolean | null;
    completed_at?: string | null;
    migrated_destination_pool_address?: string | null;
  } | null;
  [key: string]: unknown;
}

/** `GET /onchain/networks/{network}/tokens/{address}/info` */
export interface TokenInfoResponse {
  data: {
    id: string;
    type: "token";
    attributes: TokenInfoAttributes;
  };
}

export interface TopHolder {
  rank: number;
  address: string;
  label: string | null;
  amount: string;
  percentage: string;
  value: string | null;
  average_buy_price_usd?: string | null;
  total_buy_count?: number | null;
  total_sell_count?: number | null;
  unrealized_pnl_usd?: string | null;
  unrealized_pnl_percentage?: string | null;
  realized_pnl_usd?: string | null;
  realized_pnl_percentage?: string | null;
  explorer_url?: string | null;
}

/** `GET /onchain/networks/{network}/tokens/{address}/top_holders` */
export interface TopHoldersResponse {
  data: {
    id: string;
    type: "top_holder";
    attributes: {
      last_updated_at?: string;
      holders: TopHolder[];
    };
  };
}

export interface SimpleTokenPriceAttributes {
  token_prices: Record<string, string>;
  market_cap_usd?: Record<string, string>;
  h24_volume_usd?: Record<string, string>;
  h24_price_change_percentage?: Record<string, string>;
  total_reserve_in_usd?: Record<string, string>;
  last_trade_timestamp?: Record<string, string>;
}

/** `GET /onchain/simple/networks/{network}/token_price/{addresses}` */
export interface SimpleTokenPriceResponse {
  data: {
    id: string;
    type: "simple_token_price";
    attributes: SimpleTokenPriceAttributes;
  };
}

/** `GET /onchain/networks` */
export interface NetworksResponse {
  data: Array<{
    id: string;
    type: "network";
    attributes: {
      name: string;
      coingecko_asset_platform_id: string | null;
    };
  }>;
}

/** `GET /ping` */
export interface PingResponse {
  gecko_says: string;
}

/** `GET /key` — useful for confirming the key and the remaining monthly credits. */
export interface ApiUsageResponse {
  plan: string;
  rate_limit_request_per_minute: number;
  monthly_call_credit: number;
  current_total_monthly_calls: number;
  current_remaining_monthly_calls: number;
  [key: string]: unknown;
}

/** Coingecko error body, e.g. {"status":{"error_code":10005,"error_message":"..."}} */
export interface CoingeckoErrorBody {
  status?: {
    timestamp?: string;
    error_code?: number;
    error_message?: string;
  };
  error?: string;
  message?: string;
}

/** Result wrapper: every number we show can be traced to an endpoint and a fetch time. */
export interface Result<T> {
  data: T;
  provenance: Provenance;
}

export interface Provenance {
  source: "coingecko";
  /** Endpoint path template, e.g. `/onchain/networks/{network}/new_pools`. */
  endpoint: string;
  /** Concrete request URL (never contains the API key; it is sent as a header). */
  url: string;
  cached: boolean;
  /** ISO timestamp of the original successful fetch, even when served from cache. */
  fetchedAt: string;
  cacheAgeMs: number;
}
