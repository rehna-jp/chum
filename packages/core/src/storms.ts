import type { ReplayCandle, ReplayPlayback, ReplaySeries } from "./replay.js";
import { createRng } from "./rng.js";

/**
 * Storms and realized volatility — spec 6.4.
 *
 * A storm is a short window during which effective pool liquidity is multiplied
 * down (raising slippage and lowering the 5% single-trade cap). Storm intensity
 * scales with recent realized volatility computed from real Coingecko OHLCV
 * candles, and trigger times come from `SeededRng` so every storm is
 * reproducible from its seed.
 *
 * Storms NEVER modify or invent prices. Every round's mid price remains the
 * exact historical Coingecko candle close.
 */

export const DEFAULT_VOLATILITY_LOOKBACK_CANDLES = 30;
export const DEFAULT_MIN_VOLATILITY_RETURNS = 5;
export const MIN_STORM_LIQUIDITY_MULTIPLIER = 0.25;
export const MAX_STORM_LIQUIDITY_MULTIPLIER = 0.7;

const VOLATILITY_FLOOR_PCT = 10;
const VOLATILITY_CEILING_PCT = 50;
const MIN_STORM_START_ROUND = 3;
const STORM_COOLDOWN_ROUNDS = 4;
const MS_PER_DAY = 86_400_000;

export interface RealizedVolatilityInput {
  candles: readonly ReplayCandle[];
  /** Latest candle index visible at the current mark. */
  candleIndex: number;
  /** Candle width in milliseconds (default 60_000 for 1m candles). */
  candleIntervalMs?: number;
  /** Trailing candles to sample (default 30). */
  lookbackCandles?: number;
  /** Minimum return pairs required before reporting volatility (default 5). */
  minReturns?: number;
}

export interface RealizedVolatility {
  /** 24h-equivalent realized volatility in percent (sigma_interval * sqrt(intervalsPerDay) * 100). */
  dailyVolatilityPct: number;
  /** Per-interval realized volatility in percent. */
  perCandleVolatilityPct: number;
  /** Number of candle-to-candle log returns used. */
  sampleCount: number;
  /** ISO timestamp of the first candle in the trailing window. */
  windowStart: string;
  /** ISO timestamp of the last candle in the trailing window. */
  windowEnd: string;
  /** Explicit formula description. */
  method: string;
}

export interface StormWindow {
  triggerRound: number;
  endsAtRound: number;
  durationRounds: number;
  /** Multiplier applied to base pool liquidity, in [0.25, 0.70]. */
  liquidityMultiplier: number;
  /** 24h realized volatility (%) that triggered this storm. */
  triggeredByVolatilityPct: number;
  volatilitySampleCount: number;
  scenarioTime: string;
}

export interface StormRoundState {
  active: boolean;
  /** 1.0 when calm; < 1.0 during an active storm. */
  liquidityMultiplier: number;
  triggerRound: number | null;
  endsAtRound: number | null;
  roundsRemaining: number;
  triggeredByVolatilityPct: number | null;
  seed: string;
}

export interface StormSchedule {
  seed: string;
  enabled: boolean;
  series: ReplaySeries;
  lookbackCandles: number;
  minReturns: number;
  windows: StormWindow[];
}

export interface StormScheduleInput {
  series: ReplaySeries;
  playback: ReplayPlayback;
  totalRounds: number;
  seed: string | number;
  enabled?: boolean;
  lookbackCandles?: number;
  minReturns?: number;
}

export interface StormRoundEvaluation {
  round: number;
  volatility: RealizedVolatility | null;
  storm: StormRoundState;
}

/**
 * Computes interval-normalized log-return volatility from trailing Coingecko
 * OHLCV candles up to `candleIndex`. Returns `null` before `minReturns` pairs
 * exist so early rounds never fabricate a volatility figure.
 */
export function computeRealizedVolatility(
  input: RealizedVolatilityInput,
): RealizedVolatility | null {
  const {
    candles,
    candleIndex,
    candleIntervalMs = 60_000,
    lookbackCandles = DEFAULT_VOLATILITY_LOOKBACK_CANDLES,
    minReturns = DEFAULT_MIN_VOLATILITY_RETURNS,
  } = input;

  if (!Number.isInteger(candleIndex) || candleIndex < 0 || candleIndex >= candles.length) {
    throw new RangeError(`candleIndex out of bounds: ${candleIndex}`);
  }
  if (!Number.isFinite(candleIntervalMs) || candleIntervalMs <= 0) {
    throw new RangeError(`candleIntervalMs must be positive: ${candleIntervalMs}`);
  }
  if (!Number.isInteger(lookbackCandles) || lookbackCandles < 2) {
    throw new RangeError(`lookbackCandles must be an integer >= 2: ${lookbackCandles}`);
  }
  if (!Number.isInteger(minReturns) || minReturns < 2) {
    throw new RangeError(`minReturns must be an integer >= 2: ${minReturns}`);
  }

  const startIndex = Math.max(0, candleIndex - lookbackCandles + 1);
  const returns: number[] = [];

  for (let index = startIndex + 1; index <= candleIndex; index += 1) {
    const prev = candles[index - 1];
    const curr = candles[index];
    if (!prev || !curr || prev.close <= 0 || curr.close <= 0) continue;
    const elapsedMs = (curr.timestamp - prev.timestamp) * 1000;
    const dtIntervals = Math.max(1, elapsedMs / candleIntervalMs);
    returns.push(Math.log(curr.close / prev.close) / Math.sqrt(dtIntervals));
  }

  if (returns.length < minReturns) return null;

  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance =
    returns.reduce((sum, value) => {
      const diff = value - mean;
      return sum + diff * diff;
    }, 0) /
    (returns.length - 1);
  const perCandleSigma = Math.sqrt(Math.max(0, variance));
  const intervalsPerDay = MS_PER_DAY / candleIntervalMs;
  const dailySigma = perCandleSigma * Math.sqrt(intervalsPerDay);

  const firstCandle = candles[startIndex]!;
  const lastCandle = candles[candleIndex]!;

  return {
    dailyVolatilityPct: dailySigma * 100,
    perCandleVolatilityPct: perCandleSigma * 100,
    sampleCount: returns.length,
    windowStart: new Date(firstCandle.timestamp * 1000).toISOString(),
    windowEnd: new Date(lastCandle.timestamp * 1000).toISOString(),
    method: `Sample std dev of gap-normalized log returns over trailing ${returns.length} Coingecko OHLCV intervals, scaled to 24h`,
  };
}

/**
 * Maps 24h realized volatility (%) to a storm liquidity multiplier in
 * [0.25, 0.70]. Higher volatility produces a sharper liquidity contraction.
 */
export function computeStormIntensity(dailyVolatilityPct: number): number {
  if (!Number.isFinite(dailyVolatilityPct) || dailyVolatilityPct < 0) {
    throw new RangeError(`dailyVolatilityPct must be non-negative: ${dailyVolatilityPct}`);
  }
  const severity = clamp(
    (dailyVolatilityPct - VOLATILITY_FLOOR_PCT) /
      (VOLATILITY_CEILING_PCT - VOLATILITY_FLOOR_PCT),
    0,
    1,
  );
  const raw =
    MAX_STORM_LIQUIDITY_MULTIPLIER -
    severity * (MAX_STORM_LIQUIDITY_MULTIPLIER - MIN_STORM_LIQUIDITY_MULTIPLIER);
  return Math.round(raw * 100) / 100;
}

/**
 * Deterministically plans storm windows across a room's rounds from a seed
 * and real OHLCV volatility. Same inputs and seed always produce the same
 * trigger rounds and multipliers.
 */
export function buildStormSchedule(input: StormScheduleInput): StormSchedule {
  const {
    series,
    playback,
    totalRounds,
    enabled = true,
    lookbackCandles = DEFAULT_VOLATILITY_LOOKBACK_CANDLES,
    minReturns = DEFAULT_MIN_VOLATILITY_RETURNS,
  } = input;

  if (!Number.isInteger(totalRounds) || totalRounds < 1) {
    throw new RangeError(`totalRounds must be an integer >= 1: ${totalRounds}`);
  }

  const seed = String(input.seed);
  if (!enabled || totalRounds < MIN_STORM_START_ROUND) {
    return { seed, enabled, series, lookbackCandles, minReturns, windows: [] };
  }

  const rng = createRng(`storm:${seed}`);
  const windows: StormWindow[] = [];
  let cooldownUntilRound = MIN_STORM_START_ROUND - 1;

  for (let round = 1; round <= totalRounds; round += 1) {
    if (round <= cooldownUntilRound) continue;

    const tick = playback.at(round - 1);
    const vol = computeRealizedVolatility({
      candles: series.candles,
      candleIndex: tick.candleIndex,
      candleIntervalMs: series.candleIntervalMs,
      lookbackCandles,
      minReturns,
    });
    if (vol === null) continue;

    const severity = clamp(
      (vol.dailyVolatilityPct - VOLATILITY_FLOOR_PCT) /
        (VOLATILITY_CEILING_PCT - VOLATILITY_FLOOR_PCT),
      0,
      1,
    );
    let triggerProbability = 0.10 + 0.18 * severity;
    if (windows.length === 0 && round >= Math.floor(totalRounds * 0.6)) {
      triggerProbability = Math.max(triggerProbability, 0.5);
    }

    if (!rng.chance(triggerProbability)) continue;

    const duration = rng.nextInt(2, 3);
    const endsAtRound = Math.min(totalRounds, round + duration - 1);
    const liquidityMultiplier = computeStormIntensity(vol.dailyVolatilityPct);

    windows.push({
      triggerRound: round,
      endsAtRound,
      durationRounds: endsAtRound - round + 1,
      liquidityMultiplier,
      triggeredByVolatilityPct: vol.dailyVolatilityPct,
      volatilitySampleCount: vol.sampleCount,
      scenarioTime: tick.scenarioTime,
    });

    cooldownUntilRound = endsAtRound + STORM_COOLDOWN_ROUNDS;
  }

  return {
    seed,
    enabled,
    series,
    lookbackCandles,
    minReturns,
    windows,
  };
}

/** Looks up the volatility and storm state for a specific round and candle. */
export function evaluateStormRound(
  schedule: StormSchedule,
  round: number,
  candleIndex: number,
): StormRoundEvaluation {
  const volatility = computeRealizedVolatility({
    candles: schedule.series.candles,
    candleIndex,
    candleIntervalMs: schedule.series.candleIntervalMs,
    lookbackCandles: schedule.lookbackCandles,
    minReturns: schedule.minReturns,
  });

  const activeWindow = schedule.windows.find(
    (window) => round >= window.triggerRound && round <= window.endsAtRound,
  );

  if (!activeWindow) {
    return {
      round,
      volatility,
      storm: {
        active: false,
        liquidityMultiplier: 1,
        triggerRound: null,
        endsAtRound: null,
        roundsRemaining: 0,
        triggeredByVolatilityPct: null,
        seed: schedule.seed,
      },
    };
  }

  return {
    round,
    volatility,
    storm: {
      active: true,
      liquidityMultiplier: activeWindow.liquidityMultiplier,
      triggerRound: activeWindow.triggerRound,
      endsAtRound: activeWindow.endsAtRound,
      roundsRemaining: activeWindow.endsAtRound - round + 1,
      triggeredByVolatilityPct: activeWindow.triggeredByVolatilityPct,
      seed: schedule.seed,
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
