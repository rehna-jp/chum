import assert from "node:assert/strict";
import { test } from "node:test";
import { ReplayPlayback, type ReplayCandle, type ReplaySeries } from "../src/replay.js";
import {
  MAX_STORM_LIQUIDITY_MULTIPLIER,
  MIN_STORM_LIQUIDITY_MULTIPLIER,
  buildStormSchedule,
  computeRealizedVolatility,
  computeStormIntensity,
  evaluateStormRound,
} from "../src/storms.js";

function makeSeries(
  closes: readonly number[],
  options: { intervalSec?: number; startTs?: number } = {},
): ReplaySeries {
  const intervalSec = options.intervalSec ?? 60;
  const startTs = options.startTs ?? 1_765_483_200;
  const candles: ReplayCandle[] = closes.map((close, index) => ({
    timestamp: startTs + index * intervalSec,
    open: close,
    high: close * 1.005,
    low: close * 0.995,
    close,
    volume: 10_000,
  }));
  return {
    id: "synthetic",
    symbol: "TEST",
    mint: "MintTest",
    poolAddress: "PoolTest",
    candleIntervalMs: 60_000,
    candles,
  };
}

function alternatingSeries(count: number, stepLog: number): ReplaySeries {
  const closes: number[] = [1];
  for (let i = 1; i < count; i += 1) {
    const sign = i % 2 === 1 ? 1 : -1;
    closes.push(closes[i - 1]! * Math.exp(sign * stepLog));
  }
  return makeSeries(closes);
}

test("computeRealizedVolatility returns null before minReturns and matches exact log-return std dev", () => {
  const series = alternatingSeries(40, 0.005); // alternating +0.005 / -0.005 log returns

  assert.equal(
    computeRealizedVolatility({ candles: series.candles, candleIndex: 0 }),
    null,
  );
  assert.equal(
    computeRealizedVolatility({ candles: series.candles, candleIndex: 4 }),
    null,
  );

  const vol = computeRealizedVolatility({ candles: series.candles, candleIndex: 30 });
  assert.ok(vol !== null);
  assert.equal(vol.sampleCount, 29);
  // 29 alternating +/-0.005 values (15 +0.005, 14 -0.005): sample sigma ~ 0.00508
  assert.ok(vol.perCandleVolatilityPct > 0.49 && vol.perCandleVolatilityPct < 0.52);
  const expectedDaily = vol.perCandleVolatilityPct * Math.sqrt(1440);
  assert.ok(Math.abs(vol.dailyVolatilityPct - expectedDaily) < 1e-9);
  assert.match(vol.method, /trailing 29 Coingecko OHLCV intervals/);

  assert.throws(
    () => computeRealizedVolatility({ candles: series.candles, candleIndex: 99 }),
    RangeError,
  );
});

test("computeRealizedVolatility normalizes multi-minute gaps by sqrt(dt)", () => {
  // 20 candles, spaced 4 minutes apart, with 2x stepLog (0.01 = 0.005 * sqrt(4))
  const closes: number[] = [1];
  for (let i = 1; i < 20; i += 1) {
    closes.push(closes[i - 1]! * Math.exp((i % 2 === 1 ? 1 : -1) * 0.01));
  }
  const gapped = makeSeries(closes, { intervalSec: 240 });
  const regular = alternatingSeries(20, 0.005);

  const volGapped = computeRealizedVolatility({ candles: gapped.candles, candleIndex: 19 });
  const volRegular = computeRealizedVolatility({ candles: regular.candles, candleIndex: 19 });
  assert.ok(volGapped && volRegular);
  assert.ok(Math.abs(volGapped.dailyVolatilityPct - volRegular.dailyVolatilityPct) < 1e-9);
});

test("computeStormIntensity scales inversely with volatility and respects bounds", () => {
  assert.equal(computeStormIntensity(0), MAX_STORM_LIQUIDITY_MULTIPLIER);
  assert.equal(computeStormIntensity(10), MAX_STORM_LIQUIDITY_MULTIPLIER);
  assert.equal(computeStormIntensity(50), MIN_STORM_LIQUIDITY_MULTIPLIER);
  assert.equal(computeStormIntensity(120), MIN_STORM_LIQUIDITY_MULTIPLIER);

  const mild = computeStormIntensity(15);
  const moderate = computeStormIntensity(30);
  const severe = computeStormIntensity(45);
  assert.ok(mild > moderate && moderate > severe);
  assert.throws(() => computeStormIntensity(-1), RangeError);
});

test("buildStormSchedule is seeded and reproducible, and storms never alter prices", () => {
  // 1,440 1-minute candles -> 37 ticks / 38 rounds at 5s/480x
  const calmSeries = alternatingSeries(1_440, 0.003);
  const wildSeries = alternatingSeries(1_440, 0.012);

  const playbackA = new ReplayPlayback(calmSeries, { tickMs: 5_000, speed: 480 });
  const playbackB = new ReplayPlayback(calmSeries, { tickMs: 5_000, speed: 480 });
  const totalRounds = playbackA.totalTicks + 1;

  const sched1 = buildStormSchedule({
    series: calmSeries,
    playback: playbackA,
    totalRounds,
    seed: "room-alpha",
  });
  const sched2 = buildStormSchedule({
    series: calmSeries,
    playback: playbackB,
    totalRounds,
    seed: "room-alpha",
  });
  assert.deepEqual(sched1.windows, sched2.windows);
  assert.ok(sched1.windows.length >= 1, "38-round replay should schedule at least one storm");

  // Different seeds diverge in trigger timing
  const seeds = ["seed-1", "seed-2", "seed-3", "seed-4", "seed-5"].map((seed) =>
    buildStormSchedule({
      series: calmSeries,
      playback: playbackA,
      totalRounds,
      seed,
    }).windows.map((w) => w.triggerRound),
  );
  const uniqueSchedules = new Set(seeds.map((list) => JSON.stringify(list)));
  assert.ok(uniqueSchedules.size >= 3, "distinct seeds produce distinct trigger rounds");

  // Higher-volatility OHLCV series produces stronger storm contractions (lower multiplier)
  const wildPlayback = new ReplayPlayback(wildSeries, { tickMs: 5_000, speed: 480 });
  const wildSched = buildStormSchedule({
    series: wildSeries,
    playback: wildPlayback,
    totalRounds: wildPlayback.totalTicks + 1,
    seed: "room-alpha",
  });
  assert.ok(wildSched.windows.length >= 1);
  assert.ok(
    wildSched.windows[0]!.liquidityMultiplier < sched1.windows[0]!.liquidityMultiplier,
    "higher realized volatility causes deeper liquidity contraction",
  );

  // Prices at every tick are completely untouched
  for (let round = 1; round <= totalRounds; round += 1) {
    const tick = playbackA.at(round - 1);
    const evalRound = evaluateStormRound(sched1, round, tick.candleIndex);
    assert.equal(tick.priceUsd, calmSeries.candles[tick.candleIndex]!.close);
    if (evalRound.storm.active) {
      assert.ok(evalRound.storm.liquidityMultiplier < 1);
      assert.ok(evalRound.storm.triggeredByVolatilityPct !== null);
      assert.ok(evalRound.storm.roundsRemaining >= 1);
    } else {
      assert.equal(evalRound.storm.liquidityMultiplier, 1);
      assert.equal(evalRound.storm.roundsRemaining, 0);
    }
  }
});

test("disabled storm schedule stays calm at 1.0x liquidity on every round", () => {
  const series = alternatingSeries(1_440, 0.01);
  const playback = new ReplayPlayback(series, { tickMs: 5_000, speed: 480 });
  const totalRounds = playback.totalTicks + 1;

  const sched = buildStormSchedule({
    series,
    playback,
    totalRounds,
    seed: "disabled",
    enabled: false,
  });
  assert.deepEqual(sched.windows, []);

  const round10 = evaluateStormRound(sched, 10, playback.at(9).candleIndex);
  assert.equal(round10.storm.active, false);
  assert.equal(round10.storm.liquidityMultiplier, 1);
  assert.ok(round10.volatility !== null, "volatility is still reported when storms are disabled");
});
