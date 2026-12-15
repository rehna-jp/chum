import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_TWAP_MIN_SAMPLES,
  DEFAULT_TWAP_WINDOW_MS,
  computeTwap,
  type PriceSample,
} from "../src/index.js";

const WINDOW = 15_000;
const NOW = 1_000_000;

function sample(secondsAgo: number, priceUsd: number, liquidityUsd: number | null = 100_000): PriceSample {
  return { priceUsd, liquidityUsd, atMs: NOW - secondsAgo * 1000 };
}

function options(overrides: Partial<Parameters<typeof computeTwap>[1]> = {}) {
  return {
    windowMs: WINDOW,
    minSamples: DEFAULT_TWAP_MIN_SAMPLES,
    nowMs: NOW,
    ...overrides,
  };
}

describe("computeTwap", () => {
  it("defaults describe a 15s window needing 3 observations", () => {
    assert.equal(DEFAULT_TWAP_WINDOW_MS, 15_000);
    assert.equal(DEFAULT_TWAP_MIN_SAMPLES, 3);
  });

  it("weights each observation by the time it actually held", () => {
    // 12s at 1.00, then 3s at 2.00 before now: (12*1 + 3*2) / 15 = 1.2
    const result = computeTwap([sample(15, 1), sample(3, 2), sample(0, 2)], options());
    // The last sample has zero weight (it starts at now); first covers 12s,
    // second covers 3s.
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.ok(Math.abs(result.priceUsd - 1.2) < 1e-12, `got ${result.priceUsd}`);
    assert.equal(result.sampleCount, 3);
    assert.equal(result.coverageMs, 15_000);
  });

  it("resists a single spike in a thin pool", () => {
    const calm = computeTwap([sample(12, 1), sample(9, 1), sample(6, 1), sample(3, 1), sample(0, 1)], options());
    const spiked = computeTwap(
      [sample(12, 1), sample(9, 1), sample(6, 1), sample(3, 1), sample(0, 100)],
      options(),
    );
    assert.equal(calm.ok, true);
    assert.equal(spiked.ok, true);
    if (!calm.ok || !spiked.ok) return;
    // The spike has no time on the clock yet, so the mark is unchanged.
    assert.equal(spiked.priceUsd, calm.priceUsd);
    assert.ok(spiked.priceUsd < 1.01);
  });

  it("dilutes a spike that did hold for one interval", () => {
    const result = computeTwap([sample(12, 1), sample(9, 100), sample(6, 1), sample(3, 1), sample(0, 1)], options());
    assert.equal(result.ok, true);
    if (!result.ok) return;
    // The 12s covered window holds the spike for 3s: (3*100 + 9*1) / 12.
    assert.ok(Math.abs(result.priceUsd - 25.75) < 1e-9, `got ${result.priceUsd}`);
    assert.ok(result.priceUsd < 100, "the spike is diluted, not adopted");
  });

  it("reports the minimum reserve in the window, not the latest or the average", () => {
    const result = computeTwap(
      [sample(9, 1, 120_000), sample(6, 1, 80_000), sample(3, 1, 200_000), sample(0, 1, 150_000)],
      options(),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.liquidityUsd, 80_000);
    assert.equal(result.liquiditySampleCount, 4);
  });

  it("refuses to publish a mark before the minimum sample count", () => {
    const result = computeTwap([sample(6, 1), sample(3, 1)], options());
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "warming_up");
    assert.equal(result.sampleCount, 2);
  });

  it("refuses a stale feed instead of holding the last price", () => {
    const result = computeTwap(
      [sample(40, 1), sample(35, 1), sample(30, 1)],
      options({ maxStalenessMs: 10_000 }),
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "stale");
    assert.equal(result.newestSampleAgeMs, 30_000);
  });

  it("returns an explicit no_samples state for an empty feed", () => {
    const result = computeTwap([], options());
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "no_samples");
  });

  it("ignores observations outside the window", () => {
    const result = computeTwap(
      [sample(60, 999), sample(9, 1), sample(6, 1), sample(3, 1)],
      options(),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.sampleCount, 3);
    assert.ok(result.priceUsd > 0.99 && result.priceUsd < 1.01, `got ${result.priceUsd}`);
  });

  it("keeps the last observation when two share a timestamp", () => {
    const result = computeTwap(
      [sample(9, 1), sample(6, 1), sample(3, 5), { ...sample(3, 7) }],
      options(),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.sampleCount, 3);
    assert.ok(result.priceUsd > 1, "the last duplicate at that timestamp should be used");
  });

  it("clamps future-stamped samples to now and gives them no forward weight", () => {
    const result = computeTwap(
      [sample(9, 1), sample(6, 1), { priceUsd: 50, liquidityUsd: null, atMs: NOW + 5_000 }],
      options(),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    // The future sample is treated as now: 9s at 1.00, 6s at 1.00, 0s at 50.
    assert.ok(result.priceUsd > 0.99 && result.priceUsd < 1.01, `got ${result.priceUsd}`);
    assert.equal(result.newestSampleAgeMs, 0);
  });

  it("rejects invalid samples instead of averaging junk", () => {
    assert.throws(() => computeTwap([sample(3, 0)], options()), /positive/);
    assert.throws(() => computeTwap([sample(3, -1)], options()), /positive/);
    assert.throws(() => computeTwap([sample(3, Number.NaN)], options()), /positive/);
    assert.throws(
      () => computeTwap([{ priceUsd: 1, liquidityUsd: -5, atMs: NOW }], options()),
      /non-negative/,
    );
  });

  it("rejects invalid options", () => {
    assert.throws(() => computeTwap([], options({ windowMs: 0 })), /windowMs/);
    assert.throws(() => computeTwap([], options({ minSamples: 0 })), /minSamples/);
    assert.throws(() => computeTwap([], options({ nowMs: Number.NaN })), /nowMs/);
  });
});
