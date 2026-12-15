/**
 * Live market snapshot.
 *
 * The web app must not call Coingecko with the Pro key from the browser, and a
 * demo should not depend on the API being reachable. `scripts/build-market.ts`
 * therefore writes one validated JSON file (`data/market/latest.json`) holding
 * the basket report plus the prices and hourly candles for every candidate.
 *
 * Everything in the file is real Coingecko data with its own fetch time. The
 * file is never edited by hand and the loader rejects anything malformed, so a
 * broken snapshot stops the page instead of rendering a plausible-looking
 * chart. `data/replays/` remains the source for historical Replay windows.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import type { BasketReport } from "./basket.js";
import { ENDPOINTS } from "./client.js";
import { REPO_ROOT } from "./env.js";

export const MARKET_DIR = join(REPO_ROOT, "data", "market");
export const MARKET_SCHEMA_VERSION = 1;
export const MARKET_SNAPSHOT_FILE = "latest.json";

export interface MarketPrice {
  usd: number | null;
  marketCapUsd: number | null;
  h24VolumeUsd: number | null;
  h24ChangePct: number | null;
  totalReserveUsd: number | null;
  lastTradeAt: string | null;
  /** Original fetch time of this price, even when served from cache. */
  fetchedAt: string;
}

export interface MarketChart {
  timeframe: "hour";
  aggregate: number;
  currency: "usd";
  endpoint: string;
  fetchedAt: string;
  /** Raw Coingecko rows: [timestamp, open, high, low, close, volume]. */
  candles: number[][];
}

export interface MarketTokenMarket {
  mint: string;
  price: MarketPrice | null;
  /** Human-readable error when the price could not be fetched. Never a fake number. */
  priceError: string | null;
  chart: MarketChart | null;
  chartError: string | null;
}

export interface MarketSnapshot {
  schemaVersion: typeof MARKET_SCHEMA_VERSION;
  generatedAt: string;
  network: "solana";
  source: "coingecko";
  mode: "live_snapshot";
  attribution: string;
  attributionUrl: string;
  endpoints: {
    basket: string[];
    tokenPrice: string;
    poolOhlcv: string;
  };
  basket: BasketReport;
  tokens: MarketTokenMarket[];
  notes: string[];
}

function fail(message: string): never {
  throw new Error(`Invalid market snapshot: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${field} must be a non-empty string`);
  return value;
}

function requireIso(value: unknown, field: string): string {
  const raw = requireString(value, field);
  if (Number.isNaN(Date.parse(raw))) fail(`${field} must be an ISO timestamp`);
  return raw;
}

function requireNullableFinite(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${field} must be a finite number or null`);
  return value;
}

export function validateCandles(candles: unknown, field: string): number[][] {
  if (!Array.isArray(candles)) fail(`${field} must be an array of candles`);
  let previous = Number.NEGATIVE_INFINITY;
  return candles.map((row, index) => {
    if (!Array.isArray(row) || row.length < 6) fail(`${field}[${index}] must have six numbers`);
    const values = row.slice(0, 6);
    for (const value of values) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail(`${field}[${index}] contains a non-finite value`);
      }
    }
    const [timestamp, open, high, low, close, volume] = values as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (timestamp <= previous) fail(`${field} must be sorted by timestamp without duplicates`);
    previous = timestamp;
    if (open <= 0 || high <= 0 || low <= 0 || close <= 0) fail(`${field}[${index}] has a non-positive price`);
    if (high < low) fail(`${field}[${index}] has high below low`);
    if (volume < 0) fail(`${field}[${index}] has negative volume`);
    return values;
  });
}

function parsePrice(value: unknown, field: string): MarketPrice | null {
  if (value === null) return null;
  if (!isRecord(value)) fail(`${field} must be an object or null`);
  return {
    usd: requireNullableFinite(value["usd"], `${field}.usd`),
    marketCapUsd: requireNullableFinite(value["marketCapUsd"], `${field}.marketCapUsd`),
    h24VolumeUsd: requireNullableFinite(value["h24VolumeUsd"], `${field}.h24VolumeUsd`),
    h24ChangePct: requireNullableFinite(value["h24ChangePct"], `${field}.h24ChangePct`),
    totalReserveUsd: requireNullableFinite(value["totalReserveUsd"], `${field}.totalReserveUsd`),
    lastTradeAt:
      value["lastTradeAt"] === null ? null : requireIso(value["lastTradeAt"], `${field}.lastTradeAt`),
    fetchedAt: requireIso(value["fetchedAt"], `${field}.fetchedAt`),
  };
}

function parseChart(value: unknown, field: string): MarketChart | null {
  if (value === null) return null;
  if (!isRecord(value)) fail(`${field} must be an object or null`);
  if (value["timeframe"] !== "hour") fail(`${field}.timeframe must be "hour"`);
  if (value["currency"] !== "usd") fail(`${field}.currency must be "usd"`);
  const aggregate = value["aggregate"];
  if (typeof aggregate !== "number" || !Number.isInteger(aggregate) || aggregate <= 0) {
    fail(`${field}.aggregate must be a positive integer`);
  }
  return {
    timeframe: "hour",
    aggregate,
    currency: "usd",
    endpoint: requireString(value["endpoint"], `${field}.endpoint`),
    fetchedAt: requireIso(value["fetchedAt"], `${field}.fetchedAt`),
    candles: validateCandles(value["candles"], `${field}.candles`),
  };
}

/**
 * Validates a parsed JSON value and returns it typed. Throws with the offending
 * field so a corrupt cache is obvious in a stack trace.
 */
export function parseMarketSnapshot(input: unknown): MarketSnapshot {
  if (!isRecord(input)) fail("root must be an object");
  if (input["schemaVersion"] !== MARKET_SCHEMA_VERSION) {
    fail(`schemaVersion must be ${MARKET_SCHEMA_VERSION}`);
  }
  if (input["network"] !== "solana") fail('network must be "solana"');
  if (input["source"] !== "coingecko") fail('source must be "coingecko"');
  if (input["mode"] !== "live_snapshot") fail('mode must be "live_snapshot"');

  const basket = input["basket"];
  if (!isRecord(basket) || !Array.isArray(basket["candidates"])) {
    fail("basket.candidates must be an array");
  }
  for (const [index, candidate] of (basket["candidates"] as unknown[]).entries()) {
    if (!isRecord(candidate)) fail(`basket.candidates[${index}] must be an object`);
    requireString(candidate["mint"], `basket.candidates[${index}].mint`);
    if (typeof candidate["passed"] !== "boolean") fail(`basket.candidates[${index}].passed must be a boolean`);
    if (!Array.isArray(candidate["failures"])) fail(`basket.candidates[${index}].failures must be an array`);
  }

  const tokens = input["tokens"];
  if (!Array.isArray(tokens)) fail("tokens must be an array");
  const seen = new Set<string>();
  const parsedTokens = tokens.map((token, index): MarketTokenMarket => {
    if (!isRecord(token)) fail(`tokens[${index}] must be an object`);
    const mint = requireString(token["mint"], `tokens[${index}].mint`);
    if (seen.has(mint)) fail(`tokens[${index}].mint is duplicated`);
    seen.add(mint);
    return {
      mint,
      price: parsePrice(token["price"] ?? null, `tokens[${index}].price`),
      priceError:
        token["priceError"] === null || token["priceError"] === undefined
          ? null
          : requireString(token["priceError"], `tokens[${index}].priceError`),
      chart: parseChart(token["chart"] ?? null, `tokens[${index}].chart`),
      chartError:
        token["chartError"] === null || token["chartError"] === undefined
          ? null
          : requireString(token["chartError"], `tokens[${index}].chartError`),
    };
  });

  const endpoints = input["endpoints"];
  if (!isRecord(endpoints)) fail("endpoints must be an object");
  if (!Array.isArray(endpoints["basket"])) fail("endpoints.basket must be an array");

  return {
    schemaVersion: MARKET_SCHEMA_VERSION,
    generatedAt: requireIso(input["generatedAt"], "generatedAt"),
    network: "solana",
    source: "coingecko",
    mode: "live_snapshot",
    attribution: requireString(input["attribution"], "attribution"),
    attributionUrl: requireString(input["attributionUrl"], "attributionUrl"),
    endpoints: {
      basket: endpoints["basket"].map((entry, index) =>
        requireString(entry, `endpoints.basket[${index}]`),
      ),
      tokenPrice: requireString(endpoints["tokenPrice"], "endpoints.tokenPrice"),
      poolOhlcv: requireString(endpoints["poolOhlcv"], "endpoints.poolOhlcv"),
    },
    basket: basket as unknown as BasketReport,
    tokens: parsedTokens,
    notes: Array.isArray(input["notes"])
      ? input["notes"].map((note, index) => requireString(note, `notes[${index}]`))
      : [],
  };
}

/** Loads and validates a snapshot. `path` is only for tests and tooling. */
export function loadMarketSnapshot(path = join(MARKET_DIR, MARKET_SNAPSHOT_FILE)): MarketSnapshot {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(
      `No market snapshot at ${path}. Run \`npm run market:snapshot\` with a Coingecko key to create it.`,
      { cause: error },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Market snapshot at ${path} is not valid JSON.`, { cause: error });
  }
  return parseMarketSnapshot(parsed);
}

/** The attribution + endpoint constants the builder writes, re-checked here. */
export const MARKET_ENDPOINTS = {
  tokenPrice: ENDPOINTS.tokenPrice,
  poolOhlcv: ENDPOINTS.poolOhlcv,
  attribution: COINGECKO_ATTRIBUTION,
  attributionUrl: COINGECKO_ATTRIBUTION_URL,
} as const;
