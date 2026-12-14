/**
 * Deterministic Replay playback.
 *
 * The cached scenario is a list of real historical minute candles. This module
 * turns that list into a price mark per tick at an accelerated speed. It is
 * pure: no clock, no randomness, no network, no mutation of the candle data.
 *
 * Rules that keep the numbers honest:
 * - The price at a scenario time is the close of the most recent candle at or
 *   before that time. Nothing is interpolated and no candle is invented.
 * - When the series has a gap, the last close is held and the tick reports
 *   `holding: true` plus how old the mark is, so the UI can say "last trade
 *   4m ago" instead of pretending a fresh price exists.
 * - Ticks are counted, not polled from the wall clock. Tick N always maps to
 *   the same scenario time, so a replay is reproducible from (series, tick).
 */

export interface ReplayCandle {
  /** Epoch seconds of the candle open. */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ReplaySeries {
  id: string;
  symbol: string;
  /** Base-token mint. */
  mint: string;
  poolAddress: string;
  /** Candle width in milliseconds (minute candles: 60_000). */
  candleIntervalMs: number;
  /** Oldest candle first, strictly ascending timestamps. */
  candles: readonly ReplayCandle[];
}

/** 5 seconds per round is the top of the Replay range in spec 6.3. */
export const DEFAULT_REPLAY_TICK_MS = 5_000;

/**
 * 480× means one 5-second tick advances 40 minutes of market time, so a 24h
 * window is 36 rounds — about three minutes of demo at 5 seconds per round.
 */
export const DEFAULT_REPLAY_SPEED = 480;

export interface ReplayPlaybackOptions {
  /** Real milliseconds between ticks. Defaults to 5_000. */
  tickMs?: number;
  /** Market time advanced per real millisecond. Defaults to 480. */
  speed?: number;
}

export interface ReplayMark {
  /** Clamped scenario time in epoch milliseconds. */
  scenarioTimeMs: number;
  /** ISO timestamp of `scenarioTimeMs` — the historical moment being replayed. */
  scenarioTime: string;
  priceUsd: number;
  /** Index into `series.candles` that supplied the price. */
  candleIndex: number;
  /** ISO timestamp of that candle's open. */
  candleTimestamp: string;
  /** How old the mark is relative to its candle open, in ms. */
  markAgeMs: number;
  /** True when no candle exists for the current minute (sparse data). */
  holding: boolean;
}

export interface ReplayTick extends ReplayMark {
  tick: number;
  totalTicks: number;
  complete: boolean;
  /** 0 at the first candle, 1 at the end of the window. */
  progress: number;
}

/**
 * Validates a series before playback. Throws on anything that would make a
 * price untrustworthy; callers should fail closed rather than skip a candle.
 */
export function validateReplaySeries(series: ReplaySeries): void {
  if (!series || typeof series !== "object") {
    throw new TypeError("replay series must be an object");
  }
  for (const field of ["id", "symbol", "mint", "poolAddress"] as const) {
    if (typeof series[field] !== "string" || series[field].trim().length === 0) {
      throw new TypeError(`replay series.${field} must be a non-empty string`);
    }
  }
  if (!Number.isFinite(series.candleIntervalMs) || series.candleIntervalMs <= 0) {
    throw new RangeError("replay series.candleIntervalMs must be a positive number");
  }
  if (!Array.isArray(series.candles) || series.candles.length === 0) {
    throw new RangeError("replay series needs at least one candle");
  }

  let previousTimestamp = Number.NEGATIVE_INFINITY;
  for (const [index, candle] of series.candles.entries()) {
    if (!candle || typeof candle !== "object") {
      throw new TypeError(`candle ${index} is not an object`);
    }
    const values = [candle.timestamp, candle.open, candle.high, candle.low, candle.close, candle.volume];
    if (!values.every((value) => Number.isFinite(value))) {
      throw new TypeError(`candle ${index} has a non-finite value`);
    }
    if (candle.timestamp <= previousTimestamp) {
      throw new RangeError(
        `candle ${index} timestamp ${candle.timestamp} is not after the previous candle; series must be strictly ascending`,
      );
    }
    previousTimestamp = candle.timestamp;
    if (candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0) {
      throw new RangeError(`candle ${index} has a non-positive price`);
    }
    if (candle.high < candle.low) {
      throw new RangeError(`candle ${index} high ${candle.high} is below low ${candle.low}`);
    }
    if (candle.volume < 0) {
      throw new RangeError(`candle ${index} has negative volume`);
    }
  }
}

function findCandleIndex(candles: readonly ReplayCandle[], timeMs: number): number {
  let low = 0;
  let high = candles.length - 1;
  let answer = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const candle = candles[mid];
    if (candle === undefined) break;
    if (candle.timestamp * 1000 <= timeMs) {
      answer = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return answer;
}

export class ReplayPlayback {
  readonly series: ReplaySeries;
  readonly tickMs: number;
  readonly speed: number;
  readonly stepMs: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly totalTicks: number;

  #tick = 0;

  constructor(series: ReplaySeries, options: ReplayPlaybackOptions = {}) {
    validateReplaySeries(series);

    const tickMs = options.tickMs ?? DEFAULT_REPLAY_TICK_MS;
    const speed = options.speed ?? DEFAULT_REPLAY_SPEED;
    if (!Number.isFinite(tickMs) || tickMs <= 0) {
      throw new RangeError("tickMs must be a positive number");
    }
    if (!Number.isFinite(speed) || speed <= 0) {
      throw new RangeError("speed must be a positive number");
    }

    const first = series.candles[0];
    const last = series.candles[series.candles.length - 1];
    if (first === undefined || last === undefined) {
      throw new RangeError("replay series needs at least one candle");
    }

    this.series = series;
    this.tickMs = tickMs;
    this.speed = speed;
    this.stepMs = tickMs * speed;
    this.startMs = first.timestamp * 1000;
    this.endMs = last.timestamp * 1000 + series.candleIntervalMs;
    this.totalTicks = Math.max(1, Math.ceil((this.endMs - this.startMs) / this.stepMs));
  }

  /** Market time advanced by one tick. */
  get marketTimePerTickMs(): number {
    return this.stepMs;
  }

  get tickIndex(): number {
    return this.#tick;
  }

  get complete(): boolean {
    return this.#tick >= this.totalTicks;
  }

  /** Current tick without advancing. */
  current(): ReplayTick {
    return this.at(this.#tick);
  }

  /** Advances exactly one tick (clamped at the end) and returns it. */
  advance(): ReplayTick {
    if (this.#tick < this.totalTicks) this.#tick += 1;
    return this.current();
  }

  reset(): ReplayTick {
    this.#tick = 0;
    return this.current();
  }

  /** Jumps to a tick, clamped to 0..totalTicks. Fractional ticks are rejected. */
  seek(tick: number): ReplayTick {
    if (!Number.isFinite(tick) || !Number.isInteger(tick)) {
      throw new RangeError("tick must be an integer");
    }
    this.#tick = Math.min(this.totalTicks, Math.max(0, tick));
    return this.current();
  }

  /** Pure lookup: the tick that would be served at `tick`, without moving state. */
  at(tick: number): ReplayTick {
    if (!Number.isFinite(tick) || !Number.isInteger(tick)) {
      throw new RangeError("tick must be an integer");
    }
    const clampedTick = Math.min(this.totalTicks, Math.max(0, tick));
    const scenarioTimeMs = Math.min(this.endMs, this.startMs + clampedTick * this.stepMs);
    const mark = this.markAtTime(scenarioTimeMs);
    const duration = this.endMs - this.startMs;
    return {
      ...mark,
      tick: clampedTick,
      totalTicks: this.totalTicks,
      complete: scenarioTimeMs >= this.endMs,
      progress: duration <= 0 ? 1 : (scenarioTimeMs - this.startMs) / duration,
    };
  }

  /**
   * The mark at an arbitrary historical moment. Clamped to the window. The
   * price is always a real candle close (or the first candle's close before
   * the next one prints); it is never interpolated.
   */
  markAtTime(timeMs: number): ReplayMark {
    if (!Number.isFinite(timeMs)) throw new TypeError("timeMs must be a finite number");
    const clampedTime = Math.min(this.endMs, Math.max(this.startMs, timeMs));
    const candles = this.series.candles;
    let index = findCandleIndex(candles, clampedTime);
    if (index < 0) index = 0;
    const candle = candles[index];
    if (candle === undefined) {
      throw new RangeError("replay series has no candle for this time");
    }
    const candleOpenMs = candle.timestamp * 1000;
    const markAgeMs = Math.max(0, clampedTime - candleOpenMs);
    return {
      scenarioTimeMs: clampedTime,
      scenarioTime: new Date(clampedTime).toISOString(),
      priceUsd: candle.close,
      candleIndex: index,
      candleTimestamp: new Date(candleOpenMs).toISOString(),
      markAgeMs,
      holding: markAgeMs >= this.series.candleIntervalMs,
    };
  }
}
