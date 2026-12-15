/**
 * Short TWAP marks for Live mode.
 *
 * Live rooms poll Coingecko's onchain token price every few seconds. A single
 * poll is one pool observation: in a thin pool a single swap can move it a lot,
 * so a mark built from the latest tick would be easy to push around. Instead a
 * mark is the time-weighted average of the recent observations, which dilutes a
 * one-off spike without ever inventing a price.
 *
 * Rules that keep this honest:
 * - Only observed samples are used. The average is a step function: each sample
 *   holds until the next one, weighted by the milliseconds it actually covered.
 * - Below `minSamples`, or with a stale newest sample, there is no TWAP. The
 *   result is an explicit reason, never a fallback number.
 * - The returned liquidity is the *minimum* reserve observed in the window. It
 *   is the conservative choice for slippage: a temporarily inflated pool must
 *   not make a fill look cheaper than the window supports.
 * - Pure and clock-injected: the same samples always produce the same mark.
 */

export interface PriceSample {
  /** Observed mid price in USD. Must be finite and greater than zero. */
  priceUsd: number;
  /** Total pool reserve observed with that price, or null when unavailable. */
  liquidityUsd: number | null;
  /** Wall-clock observation time, epoch milliseconds. */
  atMs: number;
}

export type TwapReason = "no_samples" | "warming_up" | "stale";

export interface TwapOptions {
  /** Length of the averaging window in milliseconds. */
  windowMs: number;
  /** Observations required before a mark exists. */
  minSamples: number;
  /** Clock used as the right edge of the window. */
  nowMs: number;
  /**
   * Maximum age of the newest observation. Defaults to the window: a mark is
   * never built from data older than the window it claims to average.
   */
  maxStalenessMs?: number;
}

export interface TwapMark {
  ok: true;
  /** Time-weighted average price over the covered part of the window. */
  priceUsd: number;
  /** Minimum pool reserve observed in the window, or null when none was reported. */
  liquidityUsd: number | null;
  sampleCount: number;
  /** Oldest sample actually used. */
  windowStartMs: number;
  /** Right edge of the window (`nowMs`). */
  windowEndMs: number;
  /** Milliseconds of the window covered by samples (<= windowMs). */
  coverageMs: number;
  /** Age of the newest observation. */
  newestSampleAgeMs: number;
  newestSampleAtMs: number;
  /** Slippage-relevant reserve samples seen, including nulls dropped. */
  liquiditySampleCount: number;
}

export interface TwapUnavailable {
  ok: false;
  reason: TwapReason;
  /** Safe to show in the UI: names the problem, never a fake price. */
  message: string;
  sampleCount: number;
  newestSampleAtMs: number | null;
  newestSampleAgeMs: number | null;
}

export type TwapResult = TwapMark | TwapUnavailable;

export const DEFAULT_TWAP_WINDOW_MS = 15_000;
export const DEFAULT_TWAP_MIN_SAMPLES = 3;

function assertOptions(options: TwapOptions): void {
  if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
    throw new RangeError("windowMs must be a positive number");
  }
  if (!Number.isInteger(options.minSamples) || options.minSamples < 1) {
    throw new RangeError("minSamples must be an integer >= 1");
  }
  if (!Number.isFinite(options.nowMs)) {
    throw new RangeError("nowMs must be a finite number");
  }
  if (
    options.maxStalenessMs !== undefined &&
    (!Number.isFinite(options.maxStalenessMs) || options.maxStalenessMs < 0)
  ) {
    throw new RangeError("maxStalenessMs must be non-negative");
  }
}

function assertSample(sample: PriceSample): void {
  if (!Number.isFinite(sample.atMs)) {
    throw new RangeError("sample.atMs must be a finite number");
  }
  if (!Number.isFinite(sample.priceUsd) || sample.priceUsd <= 0) {
    throw new RangeError(`sample.priceUsd must be a positive number (got ${sample.priceUsd})`);
  }
  if (
    sample.liquidityUsd !== null &&
    (!Number.isFinite(sample.liquidityUsd) || sample.liquidityUsd < 0)
  ) {
    throw new RangeError(`sample.liquidityUsd must be non-negative or null (got ${sample.liquidityUsd})`);
  }
}

/**
 * Time-weighted average of the samples inside the window. Samples are expected
 * to be a feed log; the function sorts a copy and never mutates its input.
 */
export function computeTwap(
  samples: readonly PriceSample[],
  options: TwapOptions,
): TwapResult {
  assertOptions(options);
  const { windowMs, minSamples, nowMs } = options;
  const maxStalenessMs = options.maxStalenessMs ?? windowMs;
  const windowStartMs = nowMs - windowMs;

  // Keep only observations that fall inside the window. A sample stamped in
  // the future is clamped to now: it still cannot contribute weight beyond the
  // right edge, and it is never treated as fresher than the clock.
  const byTime = new Map<number, PriceSample>();
  for (const sample of samples) {
    assertSample(sample);
    const atMs = Math.min(sample.atMs, nowMs);
    // Duplicate timestamps: the last observation wins. Weight would be zero
    // for all but one anyway, so keeping the last is unambiguous.
    byTime.set(atMs, { ...sample, atMs });
  }

  const all = [...byTime.values()].sort((a, b) => a.atMs - b.atMs);
  const newest = all[all.length - 1] ?? null;
  const newestSampleAgeMs = newest === null ? null : Math.max(0, nowMs - newest.atMs);

  if (all.length === 0) {
    return {
      ok: false,
      reason: "no_samples",
      message: "No live price observations yet; the feed is starting up.",
      sampleCount: 0,
      newestSampleAtMs: null,
      newestSampleAgeMs: null,
    };
  }

  // Staleness is judged on the whole log: an observation that is too old is a
  // stalled feed, whether or not it would have fallen inside the window.
  if (newestSampleAgeMs !== null && newestSampleAgeMs > maxStalenessMs) {
    return {
      ok: false,
      reason: "stale",
      message:
        `The newest live price is ${(newestSampleAgeMs / 1000).toFixed(1)}s old ` +
        `(limit ${(maxStalenessMs / 1000).toFixed(0)}s), so no mark is published.`,
      sampleCount: all.length,
      newestSampleAtMs: newest?.atMs ?? null,
      newestSampleAgeMs,
    };
  }

  const ordered = all.filter((sample) => sample.atMs >= windowStartMs);
  if (ordered.length === 0) {
    return {
      ok: false,
      reason: "no_samples",
      message: "Every live observation is older than the TWAP window.",
      sampleCount: 0,
      newestSampleAtMs: newest?.atMs ?? null,
      newestSampleAgeMs,
    };
  }

  if (ordered.length < minSamples) {
    return {
      ok: false,
      reason: "warming_up",
      message:
        `Collecting live price observations: ${ordered.length}/${minSamples} in the ` +
        `${(windowMs / 1000).toFixed(0)}s TWAP window.`,
      sampleCount: ordered.length,
      newestSampleAtMs: newest?.atMs ?? null,
      newestSampleAgeMs,
    };
  }

  let weighted = 0;
  let covered = 0;
  let minLiquidity: number | null = null;
  let liquiditySampleCount = 0;

  for (const [index, sample] of ordered.entries()) {
    const next = ordered[index + 1];
    const segmentEnd = next === undefined ? nowMs : next.atMs;
    const weight = Math.max(0, segmentEnd - sample.atMs);
    if (weight > 0) {
      weighted += sample.priceUsd * weight;
      covered += weight;
    }
    if (sample.liquidityUsd !== null) {
      liquiditySampleCount += 1;
      minLiquidity =
        minLiquidity === null ? sample.liquidityUsd : Math.min(minLiquidity, sample.liquidityUsd);
    }
  }

  const first = ordered[0]!;
  if (covered <= 0) {
    // Every observation landed on the same millisecond; there is no interval
    // to average over yet.
    return {
      ok: false,
      reason: "warming_up",
      message: "Live observations are too close together to form a TWAP yet.",
      sampleCount: ordered.length,
      newestSampleAtMs: newest?.atMs ?? null,
      newestSampleAgeMs,
    };
  }

  return {
    ok: true,
    priceUsd: weighted / covered,
    liquidityUsd: minLiquidity,
    sampleCount: ordered.length,
    windowStartMs: first.atMs,
    windowEndMs: nowMs,
    coverageMs: covered,
    newestSampleAgeMs: newestSampleAgeMs ?? 0,
    newestSampleAtMs: newest?.atMs ?? nowMs,
    liquiditySampleCount,
  };
}
