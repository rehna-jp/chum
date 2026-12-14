/**
 * Cached Replay scenarios.
 *
 * The files in `data/replays/` are the only price source for Replay mode. They
 * are written by `scripts/build-replay.ts` from real Coingecko pool OHLCV and
 * are never edited by hand. This module validates every field before the
 * playback engine sees a price, so a corrupted cache fails loudly instead of
 * producing a plausible-looking chart.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  COINGECKO_ATTRIBUTION,
  ReplayPlayback,
  validateReplaySeries,
  type ReplaySeries,
} from "@chum/core";
import { ENDPOINTS } from "./client.js";
import { REPO_ROOT } from "./env.js";
import type { OhlcvCandle } from "./normalize.js";

export const REPLAY_DIR = join(REPO_ROOT, "data", "replays");
export const REPLAY_SCHEMA_VERSION = 1;

export type ReplayKind = "crash" | "pump";

/**
 * The approved scenarios. Windows and pools are historical facts verified
 * against Coingecko minute OHLCV on 2026-12-14; see docs/PROGRESS.md.
 */
export interface ReplayScenarioDefinition {
  id: string;
  file: string;
  label: string;
  kind: ReplayKind;
  /** Base-token mint, used to look up the pool's reserve snapshot. */
  baseMint: string;
  poolAddress: string;
  /** ISO boundaries. Candles outside this window are discarded. */
  windowStart: string;
  windowEnd: string;
  /** Why this window makes a useful teaching scenario. */
  context: string;
}

export const REPLAY_SCENARIOS: readonly ReplayScenarioDefinition[] = [
  {
    id: "ponke-crash-2026-12-11",
    file: "ponke-crash-2026-12-11.json",
    label: "PONKE — post-pump crash",
    kind: "crash",
    baseMint: "5z3EqYQo9HiCEs3R84RCDMu2n7anpDMxRhdK8PSWmrRC",
    poolAddress: "5uTwG3y3F5cx4YkodgTjWEHDrX5HDKZ5bZZ72x8eQ6zE",
    windowStart: "2026-12-11T20:00:00Z",
    windowEnd: "2026-12-12T20:00:00Z",
    context:
      "A +94.6% intraday pump on 11 December gave way to a 24-hour slide. Buyers who chased the top are marked at exit value, not the mid price.",
  },
  {
    id: "useless-pump-2026-09-03",
    file: "useless-pump-2026-09-03.json",
    label: "USELESS — breakout pump",
    kind: "pump",
    baseMint: "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk",
    poolAddress: "Q2sPHPdUWFMg7M7wwrQKLrn619cAucfRsmhVJffodSp",
    windowStart: "2026-09-03T09:49:00Z",
    windowEnd: "2026-09-04T09:49:00Z",
    context:
      "A sustained breakout on heavy volume. Slippage grows as the price runs, so late entries keep less of the move than the chart suggests.",
  },
];

export interface ReplayStats {
  candleCount: number;
  firstClose: number;
  lastClose: number;
  /** Close-to-close change over the window, in percent. */
  changePct: number;
  minClose: number;
  maxClose: number;
  /** Peak-to-trough close move, in percent (zero or negative). */
  maxDrawdownPct: number;
  maxDrawdownFrom: string;
  maxDrawdownTo: string;
  /** Trough-to-peak close move, in percent (zero or positive). */
  maxRunupPct: number;
  maxRunupFrom: string;
  maxRunupTo: string;
  totalVolumeUsd: number;
}

export interface ReplayLiquidity {
  /** USD reserve snapshot; null when Coingecko did not return one. */
  usd: number | null;
  fetchedAt: string;
  source: string;
  note: string;
}

export interface ReplayScenarioFile {
  schemaVersion: typeof REPLAY_SCHEMA_VERSION;
  id: string;
  label: string;
  kind: ReplayKind;
  summary: string;
  context: string;
  source: "coingecko";
  attribution: string;
  endpoint: string;
  fetchedAt: string;
  network: "solana";
  poolAddress: string;
  dexId: string | null;
  timeframe: "minute";
  aggregate: number;
  currency: "usd";
  window: { start: string; end: string; startTs: number; endTs: number };
  base: { name: string; symbol: string; address: string };
  quote: { name: string; symbol: string; address: string };
  liquidity: ReplayLiquidity;
  stats: ReplayStats;
  /**
   * Rows exactly as Coingecko returned them:
   * [timestamp, open, high, low, close, volume].
   */
  candles: number[][];
  notes: string[];
}

export interface ParsedReplayScenario {
  path: string | null;
  file: ReplayScenarioFile;
  series: ReplaySeries;
}

export interface ReplayIndexEntry {
  id: string;
  label: string;
  kind: ReplayKind;
  symbol: string;
  mint: string;
  poolAddress: string;
  window: { start: string; end: string };
  candleCount: number;
  changePct: number;
  file: string;
  fetchedAt: string;
}

export interface ReplayIndex {
  schemaVersion: typeof REPLAY_SCHEMA_VERSION;
  source: "coingecko";
  builtAt: string;
  attribution: string;
  scenarios: ReplayIndexEntry[];
}

function fail(message: string): never {
  throw new Error(`Invalid replay scenario: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${field} must be a non-empty string`);
  return value;
}

function requireFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${field} must be a finite number`);
  return value;
}

function requireIso(value: unknown, field: string): string {
  const text = requireString(value, field);
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) fail(`${field} must be an ISO timestamp`);
  return text;
}

function requireKind(value: unknown): ReplayKind {
  if (value !== "crash" && value !== "pump") fail('kind must be "crash" or "pump"');
  return value;
}

function requireToken(value: unknown, field: string): { name: string; symbol: string; address: string } {
  if (!isRecord(value)) fail(`${field} must be an object`);
  return {
    name: requireString(value["name"], `${field}.name`),
    symbol: requireString(value["symbol"], `${field}.symbol`),
    address: requireString(value["address"], `${field}.address`),
  };
}

/** Peak-to-trough and trough-to-peak moves computed from real closes only. */
export function computeReplayStats(candles: readonly OhlcvCandle[]): ReplayStats {
  if (candles.length === 0) fail("cannot compute stats for an empty candle list");

  const first = candles[0];
  const last = candles[candles.length - 1];
  if (first === undefined || last === undefined) fail("cannot compute stats for an empty candle list");

  let peak = first.close;
  let peakTs = first.timestamp;
  let trough = first.close;
  let troughTs = first.timestamp;
  let maxDrawdownPct = 0;
  let maxDrawdownFrom = first.timestamp;
  let maxDrawdownTo = first.timestamp;
  let maxRunupPct = 0;
  let maxRunupFrom = first.timestamp;
  let maxRunupTo = first.timestamp;
  let minClose = first.close;
  let maxClose = first.close;
  let totalVolumeUsd = 0;

  for (const candle of candles) {
    totalVolumeUsd += candle.volume;
    if (candle.close > maxClose) maxClose = candle.close;
    if (candle.close < minClose) minClose = candle.close;

    if (candle.close > peak) {
      peak = candle.close;
      peakTs = candle.timestamp;
    }
    const drawdown = (candle.close / peak - 1) * 100;
    if (drawdown < maxDrawdownPct) {
      maxDrawdownPct = drawdown;
      maxDrawdownFrom = peakTs;
      maxDrawdownTo = candle.timestamp;
    }

    if (candle.close < trough) {
      trough = candle.close;
      troughTs = candle.timestamp;
    }
    const runup = (candle.close / trough - 1) * 100;
    if (runup > maxRunupPct) {
      maxRunupPct = runup;
      maxRunupFrom = troughTs;
      maxRunupTo = candle.timestamp;
    }
  }

  const toIso = (seconds: number): string => new Date(seconds * 1000).toISOString();
  return {
    candleCount: candles.length,
    firstClose: first.close,
    lastClose: last.close,
    changePct: (last.close / first.close - 1) * 100,
    minClose,
    maxClose,
    maxDrawdownPct,
    maxDrawdownFrom: toIso(maxDrawdownFrom),
    maxDrawdownTo: toIso(maxDrawdownTo),
    maxRunupPct,
    maxRunupFrom: toIso(maxRunupFrom),
    maxRunupTo: toIso(maxRunupTo),
    totalVolumeUsd,
  };
}

function rowsToCandles(rows: unknown, window: { startTs: number; endTs: number }): OhlcvCandle[] {
  if (!Array.isArray(rows)) fail("candles must be an array");
  if (rows.length === 0) fail("candles must not be empty");

  const candles: OhlcvCandle[] = [];
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== 6) {
      fail(`candles[${index}] must be [timestamp, open, high, low, close, volume]`);
    }
    const values = row.map((value) => value as unknown);
    if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) {
      fail(`candles[${index}] has a non-numeric or non-finite value`);
    }
    const [timestamp, open, high, low, close, volume] = values as number[];
    if (timestamp === undefined || open === undefined || high === undefined || low === undefined || close === undefined || volume === undefined) {
      fail(`candles[${index}] is incomplete`);
    }
    if (timestamp < window.startTs || timestamp > window.endTs) {
      fail(`candles[${index}] timestamp ${timestamp} is outside the window`);
    }
    if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
      fail(`candles[${index}] has a non-positive price`);
    }
    if (high < low) fail(`candles[${index}] high is below low`);
    if (volume < 0) fail(`candles[${index}] has negative volume`);
    const previous = candles[candles.length - 1];
    if (previous !== undefined && timestamp <= previous.timestamp) {
      fail(`candles[${index}] timestamp is not after the previous candle (duplicate or unsorted)`);
    }
    candles.push({ timestamp, open, high, low, close, volume });
  }
  return candles;
}

/**
 * Validates a parsed JSON file and converts the raw rows into a playback
 * series. Throws with a specific field name; nothing is repaired silently.
 */
export function parseReplayScenario(input: unknown, path: string | null = null): ParsedReplayScenario {
  if (!isRecord(input)) fail("file must be a JSON object");
  const raw = input;

  if (raw["schemaVersion"] !== REPLAY_SCHEMA_VERSION) {
    fail(`schemaVersion must be ${REPLAY_SCHEMA_VERSION}`);
  }
  if (raw["source"] !== "coingecko") fail('source must be "coingecko"');
  if (raw["network"] !== "solana") fail('network must be "solana"');
  if (raw["timeframe"] !== "minute") fail('timeframe must be "minute"');
  if (raw["currency"] !== "usd") fail('currency must be "usd"');
  if (raw["endpoint"] !== ENDPOINTS.poolOhlcv) {
    fail(`endpoint must be ${ENDPOINTS.poolOhlcv}`);
  }

  const id = requireString(raw["id"], "id");
  const label = requireString(raw["label"], "label");
  const kind = requireKind(raw["kind"]);
  const summary = requireString(raw["summary"], "summary");
  const context = requireString(raw["context"], "context");
  const attribution = requireString(raw["attribution"], "attribution");
  if (attribution !== COINGECKO_ATTRIBUTION) {
    fail(`attribution must be "${COINGECKO_ATTRIBUTION}"`);
  }
  const fetchedAt = requireIso(raw["fetchedAt"], "fetchedAt");
  const poolAddress = requireString(raw["poolAddress"], "poolAddress");
  const aggregate = requireFinite(raw["aggregate"], "aggregate");
  if (!Number.isInteger(aggregate) || aggregate < 1) fail("aggregate must be a positive integer");

  const windowRaw = raw["window"];
  if (!isRecord(windowRaw)) fail("window must be an object");
  const windowStart = requireIso(windowRaw["start"], "window.start");
  const windowEnd = requireIso(windowRaw["end"], "window.end");
  const startTs = requireFinite(windowRaw["startTs"], "window.startTs");
  const endTs = requireFinite(windowRaw["endTs"], "window.endTs");
  if (Math.floor(Date.parse(windowStart) / 1000) !== startTs) fail("window.startTs does not match window.start");
  if (Math.floor(Date.parse(windowEnd) / 1000) !== endTs) fail("window.endTs does not match window.end");
  if (startTs >= endTs) fail("window.start must be before window.end");

  const base = requireToken(raw["base"], "base");
  const quote = requireToken(raw["quote"], "quote");

  const liquidityRaw = raw["liquidity"];
  if (!isRecord(liquidityRaw)) fail("liquidity must be an object");
  const liquidityUsd = liquidityRaw["usd"];
  if (liquidityUsd !== null && (typeof liquidityUsd !== "number" || !Number.isFinite(liquidityUsd) || liquidityUsd <= 0)) {
    fail("liquidity.usd must be a positive number or null");
  }
  const liquidity: ReplayLiquidity = {
    usd: liquidityUsd === null ? null : (liquidityUsd as number),
    fetchedAt: requireIso(liquidityRaw["fetchedAt"], "liquidity.fetchedAt"),
    source: requireString(liquidityRaw["source"], "liquidity.source"),
    note: requireString(liquidityRaw["note"], "liquidity.note"),
  };

  const statsRaw = raw["stats"];
  if (!isRecord(statsRaw)) fail("stats must be an object");
  const stats: ReplayStats = {
    candleCount: requireFinite(statsRaw["candleCount"], "stats.candleCount"),
    firstClose: requireFinite(statsRaw["firstClose"], "stats.firstClose"),
    lastClose: requireFinite(statsRaw["lastClose"], "stats.lastClose"),
    changePct: requireFinite(statsRaw["changePct"], "stats.changePct"),
    minClose: requireFinite(statsRaw["minClose"], "stats.minClose"),
    maxClose: requireFinite(statsRaw["maxClose"], "stats.maxClose"),
    maxDrawdownPct: requireFinite(statsRaw["maxDrawdownPct"], "stats.maxDrawdownPct"),
    maxDrawdownFrom: requireIso(statsRaw["maxDrawdownFrom"], "stats.maxDrawdownFrom"),
    maxDrawdownTo: requireIso(statsRaw["maxDrawdownTo"], "stats.maxDrawdownTo"),
    maxRunupPct: requireFinite(statsRaw["maxRunupPct"], "stats.maxRunupPct"),
    maxRunupFrom: requireIso(statsRaw["maxRunupFrom"], "stats.maxRunupFrom"),
    maxRunupTo: requireIso(statsRaw["maxRunupTo"], "stats.maxRunupTo"),
    totalVolumeUsd: requireFinite(statsRaw["totalVolumeUsd"], "stats.totalVolumeUsd"),
  };

  const candles = rowsToCandles(raw["candles"], { startTs, endTs });
  if (stats.candleCount !== candles.length) {
    fail(`stats.candleCount ${stats.candleCount} does not match ${candles.length} candles`);
  }
  if (stats.firstClose !== candles[0]?.close || stats.lastClose !== candles[candles.length - 1]?.close) {
    fail("stats.firstClose/lastClose do not match the candle list");
  }

  const notesRaw = raw["notes"];
  if (!Array.isArray(notesRaw) || notesRaw.some((note) => typeof note !== "string")) {
    fail("notes must be an array of strings");
  }
  const dexIdRaw = raw["dexId"];
  if (dexIdRaw !== null && typeof dexIdRaw !== "string") fail("dexId must be a string or null");

  const file: ReplayScenarioFile = {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    id,
    label,
    kind,
    summary,
    context,
    source: "coingecko",
    attribution,
    endpoint: ENDPOINTS.poolOhlcv,
    fetchedAt,
    network: "solana",
    poolAddress,
    dexId: dexIdRaw,
    timeframe: "minute",
    aggregate,
    currency: "usd",
    window: { start: windowStart, end: windowEnd, startTs, endTs },
    base,
    quote,
    liquidity,
    stats,
    candles: candles.map((candle) => [
      candle.timestamp,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
    ]),
    notes: [...notesRaw],
  };

  const series: ReplaySeries = {
    id,
    symbol: base.symbol,
    mint: base.address,
    poolAddress,
    candleIntervalMs: 60_000,
    candles: candles.map((candle) => ({ ...candle })),
  };
  validateReplaySeries(series);

  return { path, file, series };
}

export function loadReplayScenario(path: string): ParsedReplayScenario {
  const text = readFileSync(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid replay scenario at ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseReplayScenario(parsed, path);
}

export function loadReplayScenarioById(id: string, dir = REPLAY_DIR): ParsedReplayScenario {
  const definition = REPLAY_SCENARIOS.find((scenario) => scenario.id === id);
  if (!definition) {
    const known = REPLAY_SCENARIOS.map((scenario) => scenario.id).join(", ");
    throw new Error(`Unknown replay scenario "${id}". Known: ${known}`);
  }
  return loadReplayScenario(join(dir, definition.file));
}

/** Every scenario file in `dir`, oldest window first. `index.json` is skipped. */
export function listReplayScenarios(dir = REPLAY_DIR): ParsedReplayScenario[] {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .sort();
  const scenarios = files.map((name) => loadReplayScenario(join(dir, name)));
  return scenarios.sort((a, b) => a.file.window.startTs - b.file.window.startTs);
}

export function loadReplayIndex(dir = REPLAY_DIR): ReplayIndex {
  const path = join(dir, "index.json");
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed)) throw new Error(`Invalid replay index at ${path}: not an object`);
  if (parsed["schemaVersion"] !== REPLAY_SCHEMA_VERSION) {
    throw new Error(`Invalid replay index at ${path}: schemaVersion must be ${REPLAY_SCHEMA_VERSION}`);
  }
  if (parsed["source"] !== "coingecko") {
    throw new Error(`Invalid replay index at ${path}: source must be "coingecko"`);
  }
  if (!Array.isArray(parsed["scenarios"])) {
    throw new Error(`Invalid replay index at ${path}: scenarios must be an array`);
  }
  return parsed as unknown as ReplayIndex;
}

/** Convenience: the validated playback for one scenario id. */
export function createReplayPlayback(
  id: string,
  options: { dir?: string; tickMs?: number; speed?: number } = {},
): { scenario: ParsedReplayScenario; playback: ReplayPlayback } {
  const scenario = loadReplayScenarioById(id, options.dir ?? REPLAY_DIR);
  const playback = new ReplayPlayback(scenario.series, {
    ...(options.tickMs === undefined ? {} : { tickMs: options.tickMs }),
    ...(options.speed === undefined ? {} : { speed: options.speed }),
  });
  return { scenario, playback };
}
