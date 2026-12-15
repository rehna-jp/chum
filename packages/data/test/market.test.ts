import assert from "node:assert/strict";
import { test } from "node:test";
import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import {
  MARKET_ENDPOINTS,
  loadMarketSnapshot,
  parseMarketSnapshot,
  validateCandles,
} from "../src/market.js";

const T0 = Math.floor(Date.parse("2026-12-01T00:00:00.000Z") / 1000);

function candle(timestamp: number, close: number): number[] {
  return [timestamp, close, close * 1.02, close * 0.98, close, 1_000];
}

function makeCandidate(mint: string, passed: boolean): Record<string, unknown> {
  return {
    mint,
    symbol: "TEST",
    name: "Test Token",
    poolAddress: "Pool111",
    dexId: "raydium",
    sources: ["trending_pools"],
    passed,
    failures: passed ? [] : [{ code: "LOW_LIQUIDITY", message: "Too thin.", actual: 1, limit: 50_000 }],
    warnings: [],
    metrics: {
      liquidityUsd: 250_000,
      poolAgeHours: 48,
      top10HolderPct: 20,
      top10Source: "top_holders",
      holdersCount: 100,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      isHoneypot: "no",
      suspiciousReports: 0,
      gtScore: 50,
    },
    provenance: {
      tokenInfoFetchedAt: "2026-12-14T00:00:00.000Z",
      poolsFetchedAt: "2026-12-14T00:00:00.000Z",
      holdersFetchedAt: "2026-12-14T00:00:00.000Z",
    },
  };
}

function makeSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-14T00:00:00.000Z",
    network: "solana",
    source: "coingecko",
    mode: "live_snapshot",
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: COINGECKO_ATTRIBUTION_URL,
    endpoints: {
      basket: ["trending_pools"],
      tokenPrice: MARKET_ENDPOINTS.tokenPrice,
      poolOhlcv: MARKET_ENDPOINTS.poolOhlcv,
    },
    basket: {
      generatedAt: "2026-12-14T00:00:00.000Z",
      network: "solana",
      config: {},
      admitted: [],
      rejected: [],
      candidates: [makeCandidate("Mint111", true), makeCandidate("Mint222", false)],
      targetMet: false,
      discovery: [],
      notes: [],
      apiCalls: 1,
    },
    tokens: [
      {
        mint: "Mint111",
        price: {
          usd: 0.5,
          marketCapUsd: 1_000_000,
          h24VolumeUsd: 20_000,
          h24ChangePct: -4.2,
          totalReserveUsd: 250_000,
          lastTradeAt: "2026-12-14T00:00:00.000Z",
          fetchedAt: "2026-12-14T00:00:00.000Z",
        },
        priceError: null,
        chart: {
          timeframe: "hour",
          aggregate: 1,
          currency: "usd",
          endpoint: MARKET_ENDPOINTS.poolOhlcv,
          fetchedAt: "2026-12-14T00:00:00.000Z",
          candles: [candle(T0, 1), candle(T0 + 3600, 1.1)],
        },
        chartError: null,
      },
      { mint: "Mint222", price: null, priceError: "not found", chart: null, chartError: "no candles" },
    ],
    notes: ["Real data only."],
    ...overrides,
  };
}

test("a valid snapshot parses with its fetch times intact", () => {
  const snapshot = parseMarketSnapshot(makeSnapshot());
  assert.equal(snapshot.tokens.length, 2);
  assert.equal(snapshot.tokens[0]?.price?.usd, 0.5);
  assert.equal(snapshot.tokens[0]?.chart?.candles.length, 2);
  assert.equal(snapshot.tokens[1]?.price, null);
  assert.match(snapshot.tokens[1]?.priceError ?? "", /not found/);
  assert.equal(snapshot.basket.candidates.length, 2);
});

test("a snapshot without attribution is rejected", () => {
  assert.throws(() => parseMarketSnapshot(makeSnapshot({ attribution: "" })), /attribution/);
});

test("candles must be sorted, finite and positive", () => {
  assert.throws(
    () => validateCandles([candle(T0 + 3600, 1), candle(T0, 1)], "candles"),
    /sorted/,
  );
  assert.throws(() => validateCandles([candle(T0, -1)], "candles"), /non-positive/);
  assert.throws(() => validateCandles([[T0, 1, "x", 1, 1, 1]], "candles"), /non-finite/);
  assert.throws(() => validateCandles([[T0, 1, 1, 2, 1, 1]], "candles"), /high below low/);
});

test("duplicate market tokens are rejected", () => {
  const snapshot = makeSnapshot();
  const tokens = snapshot["tokens"] as unknown[];
  (snapshot as Record<string, unknown>)["tokens"] = [...tokens, tokens[0]];
  assert.throws(() => parseMarketSnapshot(snapshot), /duplicated/);
});

test("the committed snapshot is valid and joins every candidate to a mark", () => {
  const snapshot = loadMarketSnapshot();
  assert.equal(snapshot.attribution, COINGECKO_ATTRIBUTION);
  assert.equal(snapshot.basket.candidates.length, snapshot.tokens.length);
  const byMint = new Map(snapshot.tokens.map((token) => [token.mint, token]));
  for (const candidate of snapshot.basket.candidates) {
    const token = byMint.get(candidate.mint);
    assert.ok(token, `missing market data for ${candidate.symbol ?? candidate.mint}`);
    assert.ok(
      token.price?.usd !== null || (token.chart?.candles.length ?? 0) > 0 || token.chartError,
      `${candidate.symbol ?? candidate.mint} has neither a price nor a stated chart error`,
    );
    for (const row of token.chart?.candles ?? []) {
      assert.equal(row.length, 6);
      assert.ok(row.every((value) => Number.isFinite(value)));
    }
  }
});
