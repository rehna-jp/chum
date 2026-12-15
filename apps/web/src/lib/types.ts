/**
 * View models shared by server pages and client components.
 *
 * These types are serializable on purpose: the server reads and validates the
 * committed Coingecko snapshots, then hands plain objects to the browser. No
 * API key, cache or SDK ever reaches a client component.
 */

export type TokenMode = "market" | "replay";

export interface ReasonView {
  code: string;
  message: string;
  actual: number | string | null;
  limit: number | string | null;
}

export interface TokenMetricsView {
  liquidityUsd: number | null;
  poolAgeHours: number | null;
  top10HolderPct: number | null;
  top10Source: "top_holders" | "token_info" | null;
  holdersCount: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  isHoneypot: "yes" | "no" | "unknown" | null;
  suspiciousReports: number | null;
  gtScore: number | null;
}

/** One authority, Coingecko value beside the on-chain value. */
export interface AuthoritySideView {
  coingeckoActive: boolean | null;
  onchainAuthority: string | null;
  onchainActive: boolean | null;
  status: "match" | "mismatch" | "coingecko_unknown";
}

export interface AuthorityCheckView {
  status: "checked" | "error";
  overall: "match" | "mismatch" | "coingecko_unknown" | "error";
  mintAuthority: AuthoritySideView | null;
  freezeAuthority: AuthoritySideView | null;
  tokenProgram: string | null;
  decimals: number | null;
  error: string | null;
}

/** Provenance for the committed Solana RPC check, shown above the basket. */
export interface AuthoritySourceView {
  generatedAt: string;
  network: "mainnet-beta";
  rpcHost: string;
  coingeckoSnapshotGeneratedAt: string;
  note: string;
  checkedCount: number;
  matchCount: number;
  mismatchCount: number;
  errorCount: number;
  uncheckedCount: number;
}

export interface PriceView {
  /** Mid price in USD per token; null when no honest mark exists. */
  usd: number | null;
  label: string;
  fetchedAt: string | null;
  endpoint: string | null;
  changePct: number | null;
  changeLabel: string;
  marketCapUsd: number | null;
  h24VolumeUsd: number | null;
  lastTradeAt: string | null;
}

export interface ChartView {
  candles: number[][];
  timeframe: "minute" | "hour";
  fetchedAt: string | null;
  endpoint: string;
  label: string;
  error: string | null;
}

export interface LiquidityView {
  usd: number | null;
  fetchedAt: string | null;
  source: string;
  note: string;
  isSnapshot: boolean;
}

export interface ScenarioView {
  id: string;
  label: string;
  kind: "crash" | "pump";
  summary: string;
  context: string;
  windowStart: string;
  windowEnd: string;
  candleCount: number;
  changePct: number;
  maxDrawdownPct: number;
  maxRunupPct: number;
  totalVolumeUsd: number;
}

export interface TokenView {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  dexId: string | null;
  mode: TokenMode;
  /** null for Replay scenarios: they are not evaluated by the Live basket filter. */
  passed: boolean | null;
  failures: ReasonView[];
  warnings: ReasonView[];
  metrics: TokenMetricsView | null;
  provenance: {
    tokenInfoFetchedAt: string | null;
    poolsFetchedAt: string | null;
    holdersFetchedAt: string | null;
  } | null;
  sources: string[];
  price: PriceView;
  liquidity: LiquidityView;
  chart: ChartView;
  disclosures: string[];
  scenario: ScenarioView | null;
  dataErrors: string[];
}

export interface BasketCandidateView {
  mint: string;
  symbol: string | null;
  name: string | null;
  poolAddress: string;
  dexId: string | null;
  passed: boolean;
  failures: ReasonView[];
  warnings: ReasonView[];
  metrics: TokenMetricsView;
  sources: string[];
  priceUsd: number | null;
  tokenInfoFetchedAt: string | null;
  /** Null when this mint was never checked (or the committed report is missing). */
  authorityCheck: AuthorityCheckView | null;
}

export interface BasketRulesView {
  sources: string[];
  targetSize: number;
  minLiquidityUsd: number;
  minPoolAgeHours: number;
  maxTop10HolderPct: number;
  requireMintAuthorityRevoked: boolean;
  requireFreezeAuthorityRevoked: boolean;
  rejectHoneypot: boolean;
  rejectUnknownHoneypot: boolean;
  feeRate: number;
  maxPositionFraction: number;
}

export interface BasketView {
  generatedAt: string;
  candidates: BasketCandidateView[];
  admitted: number;
  rejected: number;
  targetMet: boolean;
  rules: BasketRulesView;
  discovery: Array<{ source: string; pools: number; used: number; error: string | null }>;
  notes: string[];
  attribution: string;
  attributionUrl: string;
  /** Committed Solana RPC comparison, or null when no check has been run. */
  authoritySource: AuthoritySourceView | null;
  /** Set when authorities.json exists but could not be parsed. */
  authorityError: string | null;
}

export interface ReplayCardView {
  id: string;
  mint: string;
  symbol: string;
  label: string;
  kind: "crash" | "pump";
  summary: string;
  windowStart: string;
  windowEnd: string;
  candleCount: number;
  changePct: number;
  liquidityUsd: number | null;
  liquidityFetchedAt: string | null;
  fetchedAt: string;
}
