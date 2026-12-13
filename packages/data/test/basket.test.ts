import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adjustedTop10Pct,
  buildBasket,
  evaluateCandidate,
  mergeCandidates,
  type BasketConfig,
  type BasketDataClient,
  type CandidateToken,
} from "../src/basket.js";
import { CoingeckoError } from "../src/errors.js";
import type { NormalizedHolder, NormalizedPool, NormalizedTokenInfo } from "../src/normalize.js";
import type {
  IncludedResource,
  Pool,
  PoolsListResponse,
  Provenance,
  Result,
  TokenInfoResponse,
  TopHoldersResponse,
} from "../src/types.js";

const NOW = Date.parse("2026-12-12T00:00:00.000Z");
const OLD_POOL = "2026-12-01T00:00:00.000Z"; // 264h before NOW

const TEST_CONFIG: BasketConfig = {
  sources: ["trending_pools"],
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
  knownBurnAddresses: ["BURN111"],
  excludedMints: ["So11111111111111111111111111111111111111112"],
};

function makePool(overrides: Partial<NormalizedPool> = {}): NormalizedPool {
  return {
    poolAddress: "Pool111",
    name: "TEST / SOL",
    dexId: "raydium",
    createdAt: OLD_POOL,
    ageHours: 264,
    baseToken: { id: "solana_Mint111", address: "Mint111", symbol: "TEST", name: "Test Token" },
    quoteToken: {
      id: "solana_So11111111111111111111111111111111111111112",
      address: "So11111111111111111111111111111111111111112",
      symbol: "SOL",
      name: "Solana",
    },
    baseTokenPriceUsd: 0.01,
    quoteTokenPriceUsd: 100,
    reserveUsd: 200_000,
    volumeUsd: { h24: 50_000 },
    priceChangePct: { h24: 1 },
    fdvUsd: 1_000_000,
    marketCapUsd: 1_000_000,
    suspiciousReports: 0,
    ...overrides,
  };
}

function makeInfo(overrides: Partial<NormalizedTokenInfo> = {}): NormalizedTokenInfo {
  return {
    mint: "Mint111",
    name: "Test Token",
    symbol: "TEST",
    decimals: 6,
    coingeckoCoinId: null,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    isHoneypot: "no",
    holdersCount: 5_000,
    top10HolderPct: 30,
    holdersLastUpdated: "2026-12-11T00:00:00.000Z",
    gtScore: 60,
    gtVerified: true,
    categories: [],
    launchpadCompleted: null,
    developerHoldingPct: null,
    ...overrides,
  };
}

function makeHolder(rank: number, percentage: number, address = `Holder${rank}`): NormalizedHolder {
  return {
    rank,
    address,
    label: null,
    amount: 1_000,
    percentage,
    valueUsd: 100,
    explorerUrl: null,
  };
}

function makeCandidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  const pool = makePool();
  return {
    mint: "Mint111",
    sources: ["trending_pools"],
    pool,
    pools: [pool],
    tokenInfo: makeInfo(),
    infoError: null,
    holders: null,
    holdersError: null,
    ...overrides,
  };
}

function codes(verdict: CandidateToken extends never ? never : ReturnType<typeof evaluateCandidate>): string[] {
  return verdict.failures.map((failure) => failure.code);
}

test("a healthy token passes and reports its metrics", () => {
  const verdict = evaluateCandidate(makeCandidate(), TEST_CONFIG, { now: NOW });

  assert.equal(verdict.passed, true);
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.metrics.liquidityUsd, 200_000);
  assert.equal(verdict.metrics.poolAgeHours, 264);
  assert.equal(verdict.metrics.top10HolderPct, 30);
  assert.equal(verdict.metrics.top10Source, "token_info");
  assert.equal(verdict.symbol, "TEST");
});

test("liquidity below the floor is rejected", () => {
  const verdict = evaluateCandidate(makeCandidate({ pool: makePool({ reserveUsd: 10_000 }) }), TEST_CONFIG, {
    now: NOW,
  });
  assert.equal(verdict.passed, false);
  assert.deepEqual(codes(verdict), ["LOW_LIQUIDITY"]);
  assert.match(verdict.failures[0]?.message ?? "", /\$10,000.*\$50,000/);
});

test("missing liquidity is a rejection, not a zero", () => {
  const verdict = evaluateCandidate(makeCandidate({ pool: makePool({ reserveUsd: null }) }), TEST_CONFIG, {
    now: NOW,
  });
  assert.deepEqual(codes(verdict), ["LOW_LIQUIDITY"]);
  assert.equal(verdict.failures[0]?.actual, null);
});

test("pool age: too new fails, exactly at the floor passes, unknown fails", () => {
  const tooNew = evaluateCandidate(
    makeCandidate({ pool: makePool({ createdAt: "2026-12-11T12:00:00.000Z" }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(tooNew), ["POOL_TOO_NEW"]);
  assert.match(tooNew.failures[0]?.message ?? "", /12\.0h old; the minimum is 24h/);

  const exactlyAtFloor = evaluateCandidate(
    makeCandidate({ pool: makePool({ createdAt: "2026-12-11T00:00:00.000Z" }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.equal(exactlyAtFloor.passed, true);

  const unknown = evaluateCandidate(
    makeCandidate({ pool: makePool({ createdAt: null, ageHours: null }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(unknown), ["POOL_AGE_UNKNOWN"]);
});

test("active or unknown mint authority is rejected", () => {
  const active = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ mintAuthorityActive: true }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(active), ["MINT_AUTHORITY_ACTIVE"]);

  const unknown = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ mintAuthorityActive: null }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(unknown), ["MINT_AUTHORITY_UNKNOWN"]);
});

test("active or unknown freeze authority is rejected", () => {
  const active = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ freezeAuthorityActive: true }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(active), ["FREEZE_AUTHORITY_ACTIVE"]);

  const unknown = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ freezeAuthorityActive: null }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(unknown), ["FREEZE_AUTHORITY_UNKNOWN"]);
});

test("top-10 concentration above the limit is rejected; at the limit passes", () => {
  const tooConcentrated = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ top10HolderPct: 75 }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(tooConcentrated), ["TOP10_CONCENTRATION"]);
  assert.equal(tooConcentrated.metrics.top10HolderPct, 75);

  const atLimit = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ top10HolderPct: 60 }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.equal(atLimit.passed, true);
});

test("missing holder concentration is rejected rather than assumed safe", () => {
  const verdict = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ top10HolderPct: null }), holders: null }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(verdict), ["TOP10_UNAVAILABLE"]);
});

test("honeypot: flagged fails, unknown warns by default, strict config rejects it", () => {
  const flagged = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ isHoneypot: "yes" }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(flagged), ["HONEYPOT"]);

  const unknown = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ isHoneypot: "unknown" }) }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.equal(unknown.passed, true);
  assert.deepEqual(
    unknown.warnings.map((warning) => warning.code),
    ["HONEYPOT_UNKNOWN"],
  );

  const strict = evaluateCandidate(
    makeCandidate({ tokenInfo: makeInfo({ isHoneypot: "unknown" }) }),
    { ...TEST_CONFIG, rejectUnknownHoneypot: true },
    { now: NOW },
  );
  assert.deepEqual(codes(strict), ["HONEYPOT_UNKNOWN"]);
});

test("missing token info fails closed with a security reason", () => {
  const verdict = evaluateCandidate(
    makeCandidate({ tokenInfo: null, infoError: "HTTP 404" }),
    TEST_CONFIG,
    { now: NOW },
  );
  assert.deepEqual(codes(verdict), ["SECURITY_DATA_UNAVAILABLE", "TOP10_UNAVAILABLE"]);
  assert.match(verdict.failures[0]?.message ?? "", /HTTP 404/);
});

test("adjusted top-10 ignores pool and burn addresses when the list is complete", () => {
  const holders = [
    makeHolder(1, 20, "BURN111"),
    makeHolder(2, 15, "Pool111"),
    ...Array.from({ length: 10 }, (_, index) => makeHolder(index + 3, 2)),
  ];
  const adjusted = adjustedTop10Pct(holders, { excluded: new Set(["BURN111", "Pool111"]), count: 10 });

  assert.equal(adjusted.complete, true);
  assert.equal(adjusted.pct, 20);
  assert.deepEqual(adjusted.excluded, ["BURN111", "Pool111"]);
});

test("adjusted top-10 returns null when exclusions would understate concentration", () => {
  // Only ten holders were returned and one is a burn address, so nine real
  // wallets remain: that cannot stand in for a top-10 figure.
  const holders = [
    makeHolder(1, 20, "BURN111"),
    ...Array.from({ length: 9 }, (_, index) => makeHolder(index + 2, 2)),
  ];
  const adjusted = adjustedTop10Pct(holders, { excluded: new Set(["BURN111"]), count: 10 });
  assert.equal(adjusted.complete, false);
  assert.equal(adjusted.pct, null);
  assert.equal(adjusted.used, 9);
});

test("an incomplete holder list falls back to token info with a warning", () => {
  const verdict = evaluateCandidate(
    makeCandidate({
      holders: {
        lastUpdatedAt: "2026-12-11T00:00:00.000Z",
        holders: [makeHolder(1, 20, "BURN111"), makeHolder(2, 5), makeHolder(3, 5)],
        topHoldersPct: 30,
      },
      tokenInfo: makeInfo({ top10HolderPct: 42 }),
    }),
    TEST_CONFIG,
    { now: NOW },
  );

  assert.equal(verdict.passed, true);
  assert.equal(verdict.metrics.top10HolderPct, 42);
  assert.equal(verdict.metrics.top10Source, "token_info");
  assert.deepEqual(
    verdict.warnings.map((warning) => warning.code),
    ["HOLDERS_PARTIAL"],
  );
});

test("a complete holder list wins over the token-info figure", () => {
  const holders = Array.from({ length: 12 }, (_, index) => makeHolder(index + 1, 3));
  const verdict = evaluateCandidate(
    makeCandidate({
      holders: { lastUpdatedAt: null, holders, topHoldersPct: 36 },
      tokenInfo: makeInfo({ top10HolderPct: 55 }),
    }),
    TEST_CONFIG,
    { now: NOW },
  );

  assert.equal(verdict.metrics.top10Source, "top_holders");
  assert.equal(verdict.metrics.top10HolderPct, 30);
  assert.equal(verdict.metrics.top10HolderPct, 30);
});

test("every failure is reported, not just the first", () => {
  const verdict = evaluateCandidate(
    makeCandidate({
      pool: makePool({ reserveUsd: 1_000, createdAt: "2026-12-11T23:00:00.000Z" }),
      tokenInfo: makeInfo({ mintAuthorityActive: true, freezeAuthorityActive: true, top10HolderPct: 90 }),
    }),
    TEST_CONFIG,
    { now: NOW },
  );

  assert.deepEqual(codes(verdict), [
    "LOW_LIQUIDITY",
    "POOL_TOO_NEW",
    "MINT_AUTHORITY_ACTIVE",
    "FREEZE_AUTHORITY_ACTIVE",
    "TOP10_CONCENTRATION",
  ]);
});

test("suspicious reports fail only when the threshold is enabled", () => {
  const candidate = makeCandidate({ pool: makePool({ suspiciousReports: 7 }) });

  const warningOnly = evaluateCandidate(candidate, TEST_CONFIG, { now: NOW });
  assert.equal(warningOnly.passed, true);
  assert.deepEqual(
    warningOnly.warnings.map((warning) => warning.code),
    ["SUSPICIOUS_REPORTS"],
  );

  const strict = evaluateCandidate(candidate, { ...TEST_CONFIG, maxSuspiciousReports: 5 }, { now: NOW });
  assert.deepEqual(codes(strict), ["SUSPICIOUS_REPORTS"]);
});

test("thresholds are configurable per run", () => {
  const candidate = makeCandidate({ pool: makePool({ reserveUsd: 20_000, createdAt: "2026-12-11T18:00:00.000Z" }) });

  assert.equal(evaluateCandidate(candidate, TEST_CONFIG, { now: NOW }).passed, false);
  assert.equal(
    evaluateCandidate(
      candidate,
      { ...TEST_CONFIG, minLiquidityUsd: 10_000, minPoolAgeHours: 6 },
      { now: NOW },
    ).passed,
    true,
  );
});

test("mergeCandidates dedupes by mint, keeps the deepest pool and merges sources", () => {
  const shallow = makePool({ poolAddress: "PoolShallow", reserveUsd: 10_000 });
  const deep = makePool({ poolAddress: "PoolDeep", reserveUsd: 90_000 });
  const merged = mergeCandidates([
    { pool: shallow, source: "new_pools" },
    { pool: deep, source: "trending_pools" },
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.pool.poolAddress, "PoolDeep");
  assert.deepEqual(merged[0]?.sources.sort(), ["new_pools", "trending_pools"]);
});

// --- buildBasket with a stubbed client -------------------------------------

const provenance = (endpoint: string): Provenance => ({
  source: "coingecko",
  endpoint,
  url: "https://example.test",
  cached: false,
  fetchedAt: "2026-12-12T00:00:00.000Z",
  cacheAgeMs: 0,
});

const wrap = <T>(data: T, endpoint: string): Result<T> => ({ data, provenance: provenance(endpoint) });

function rawPool(input: {
  address: string;
  mint: string;
  symbol: string;
  reserveUsd: number;
  createdAt: string;
}): Pool {
  return {
    id: `solana_${input.address}`,
    type: "pool",
    attributes: {
      base_token_price_usd: "0.01",
      quote_token_price_usd: "150",
      address: input.address,
      name: `${input.symbol} / SOL`,
      pool_created_at: input.createdAt,
      reserve_in_usd: String(input.reserveUsd),
      volume_usd: { h24: "1000" },
      price_change_percentage: { h24: "1" },
      community_sus_report: 0,
    },
    relationships: {
      base_token: { data: { id: `solana_${input.mint}`, type: "token" } },
      quote_token: { data: { id: "solana_SOL", type: "token" } },
      dex: { data: { id: "raydium", type: "dex" } },
    },
  };
}

function tokenResource(mint: string, symbol: string): IncludedResource {
  return {
    id: `solana_${mint}`,
    type: "token",
    attributes: {
      address: mint,
      name: symbol,
      symbol,
      decimals: 6,
      image_url: null,
      coingecko_coin_id: null,
    },
  };
}

function rawInfo(mint: string, overrides: Record<string, unknown> = {}): TokenInfoResponse {
  return {
    data: {
      id: `solana_${mint}`,
      type: "token",
      attributes: {
        address: mint,
        name: "Token",
        symbol: "TOK",
        decimals: 6,
        mint_authority: "no",
        freeze_authority: "no",
        is_honeypot: "no",
        holders: { count: 1_000, distribution_percentage: { top_10: "25" } },
        ...overrides,
      },
    },
  } as TokenInfoResponse;
}

test("buildBasket discovers, dedupes, survives a failing source and a 404 holder list", async () => {
  const shared = rawPool({
    address: "PoolShared",
    mint: "MintA",
    symbol: "AAA",
    reserveUsd: 120_000,
    createdAt: OLD_POOL,
  });
  const newOnly = rawPool({
    address: "PoolNew",
    mint: "MintB",
    symbol: "BBB",
    reserveUsd: 80_000,
    createdAt: "2026-12-11T23:00:00.000Z",
  });

  const client: BasketDataClient = {
    getNewPools: async () =>
      wrap<PoolsListResponse>(
        {
          data: [newOnly, shared],
          included: [tokenResource("MintB", "BBB"), tokenResource("MintA", "AAA")],
        },
        "/new_pools",
      ),
    getTrendingPools: async () =>
      wrap<PoolsListResponse>(
        { data: [shared], included: [tokenResource("MintA", "AAA")] },
        "/trending_pools",
      ),
    getMegafilterPools: async () => {
      throw new CoingeckoError({ message: "plan restricted", status: 403, code: 10005 });
    },
    getTokenInfo: async ({ address }) => wrap(rawInfo(address), "/token_info"),
    getTokenTopPools: async () =>
      wrap<PoolsListResponse>({ data: [shared], included: [] }, "/top_pools"),
    getTopHolders: async ({ address }) => {
      if (address === "MintB") {
        throw new CoingeckoError({ message: "Not found", status: 404 });
      }
      const holders = Array.from({ length: 12 }, (_, index) => ({
        rank: index + 1,
        address: `Holder${index + 1}`,
        label: null,
        amount: "1",
        percentage: "2",
        value: "1",
      }));
      return wrap<TopHoldersResponse>(
        { data: { id: `solana_${address}`, type: "top_holder", attributes: { holders } } },
        "/top_holders",
      );
    },
  };

  const report = await buildBasket({
    client,
    config: { ...TEST_CONFIG, sources: ["new_pools", "trending_pools", "megafilter"], targetSize: 2 },
    now: () => NOW,
  });

  // megafilter failed but the run continued
  const megafilter = report.discovery.find((entry) => entry.source === "megafilter");
  assert.match(megafilter?.error ?? "", /plan restricted/);
  assert.ok(report.notes.some((note) => note.includes("megafilter unavailable")));
  assert.ok(report.notes.some((note) => note.includes("of 2 target tokens passed")));

  // MintA was discovered twice and merged, keeping the deeper/shared pool
  assert.equal(report.candidates.length, 2);
  const mintA = report.candidates.find((verdict) => verdict.mint === "MintA");
  assert.deepEqual(mintA?.sources.sort(), ["new_pools", "trending_pools"]);
  assert.equal(mintA?.metrics.top10Source, "top_holders");
  assert.equal(mintA?.metrics.top10HolderPct, 20);
  assert.equal(mintA?.passed, true);

  // MintB is brand new and its holder list 404s, so it falls back and is rejected on age
  const mintB = report.candidates.find((verdict) => verdict.mint === "MintB");
  assert.equal(mintB?.passed, false);
  assert.ok(mintB?.failures.some((failure) => failure.code === "POOL_TOO_NEW"));
  assert.equal(mintB?.metrics.top10Source, "token_info");

  assert.equal(report.admitted.length, 1);
  assert.equal(report.rejected.length, 1);
  assert.equal(report.targetMet, false);
  assert.ok(report.apiCalls > 0);
  assert.equal(report.generatedAt, new Date(NOW).toISOString());
});
