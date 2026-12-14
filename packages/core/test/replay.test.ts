import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_REPLAY_SPEED,
  DEFAULT_REPLAY_TICK_MS,
  ReplayPlayback,
  validateReplaySeries,
  type ReplayCandle,
  type ReplaySeries,
} from "../src/replay.js";

const T0 = Math.floor(Date.parse("2026-09-03T09:00:00.000Z") / 1000);

function candle(overrides: Partial<ReplayCandle> = {}): ReplayCandle {
  return {
    timestamp: T0,
    open: 1,
    high: 1.1,
    low: 0.9,
    close: 1,
    volume: 100,
    ...overrides,
  };
}

function series(candles: ReplayCandle[], overrides: Partial<ReplaySeries> = {}): ReplaySeries {
  return {
    id: "test",
    symbol: "TEST",
    mint: "Mint111",
    poolAddress: "Pool111",
    candleIntervalMs: 60_000,
    candles,
    ...overrides,
  };
}

const THREE_MINUTES = series([
  candle({ timestamp: T0, close: 1 }),
  candle({ timestamp: T0 + 60, close: 2 }),
  candle({ timestamp: T0 + 120, close: 3 }),
]);

test("tick 0 marks the first candle and advances by tick × tickMs × speed", () => {
  const playback = new ReplayPlayback(THREE_MINUTES, { tickMs: 1_000, speed: 60 });
  assert.equal(playback.stepMs, 60_000);
  assert.equal(playback.marketTimePerTickMs, 60_000);
  assert.equal(playback.totalTicks, 3);
  assert.equal(playback.startMs, T0 * 1000);
  assert.equal(playback.endMs, (T0 + 180) * 1000);

  const first = playback.current();
  assert.equal(first.tick, 0);
  assert.equal(first.priceUsd, 1);
  assert.equal(first.scenarioTime, "2026-09-03T09:00:00.000Z");
  assert.equal(first.complete, false);
  assert.equal(first.progress, 0);
  assert.equal(first.holding, false);

  const second = playback.advance();
  assert.equal(second.tick, 1);
  assert.equal(second.priceUsd, 2);
  assert.equal(second.scenarioTime, "2026-09-03T09:01:00.000Z");
  assert.equal(second.candleIndex, 1);

  const third = playback.advance();
  assert.equal(third.tick, 2);
  assert.equal(third.priceUsd, 3);
  assert.equal(third.progress, 2 / 3);
});

test("the last tick lands exactly on the end and clamps there", () => {
  const playback = new ReplayPlayback(THREE_MINUTES, { tickMs: 1_000, speed: 60 });
  playback.seek(3);
  const end = playback.current();
  assert.equal(end.scenarioTime, "2026-09-03T09:03:00.000Z");
  assert.equal(end.complete, true);
  assert.equal(end.progress, 1);
  assert.equal(end.priceUsd, 3);
  assert.equal(end.holding, true, "no candle opens at the end of the window");

  const again = playback.advance();
  assert.equal(again.tick, 3);
  assert.equal(again.complete, true);
});

test("gaps hold the previous close and report the mark age instead of interpolating", () => {
  const sparse = series([
    candle({ timestamp: T0, close: 1 }),
    candle({ timestamp: T0 + 600, close: 5 }),
  ]);
  const playback = new ReplayPlayback(sparse, { tickMs: 1_000, speed: 300 });
  assert.equal(playback.totalTicks, 3);

  const held = playback.at(1); // +300s, between the two candles
  assert.equal(held.priceUsd, 1);
  assert.equal(held.candleIndex, 0);
  assert.equal(held.markAgeMs, 300_000);
  assert.equal(held.holding, true);

  const next = playback.at(2); // +600s, the second candle
  assert.equal(next.priceUsd, 5);
  assert.equal(next.candleIndex, 1);
  assert.equal(next.markAgeMs, 0);
  assert.equal(next.holding, false);
});

test("markAtTime clamps to the window and never invents an in-between price", () => {
  const playback = new ReplayPlayback(THREE_MINUTES, { tickMs: 1_000, speed: 60 });
  const between = playback.markAtTime((T0 + 30) * 1000);
  assert.equal(between.priceUsd, 1);
  assert.equal(between.markAgeMs, 30_000);

  const before = playback.markAtTime(0);
  assert.equal(before.scenarioTimeMs, T0 * 1000);
  const after = playback.markAtTime(Date.parse("2030-01-01T00:00:00Z"));
  assert.equal(after.scenarioTimeMs, playback.endMs);
});

test("the same tick sequence always produces the same prices", () => {
  const candles: ReplayCandle[] = [];
  for (let i = 0; i < 200; i += 1) {
    // Deliberate gaps: every 7th candle is missing.
    if (i % 7 === 0 && i > 0) continue;
    const price = 1 + i * 0.013 + (i % 5) * 0.002;
    candles.push(
      candle({
        timestamp: T0 + i * 60,
        open: price,
        high: price * 1.01,
        low: price * 0.99,
        close: price,
        volume: 1_000 + i,
      }),
    );
  }
  const make = () => new ReplayPlayback(series(candles), { tickMs: 500, speed: 120 });
  const first = make();
  const second = make();

  const a: unknown[] = [];
  const b: unknown[] = [];
  for (let i = 0; i < 120; i += 1) {
    a.push(first.advance());
    b.push(second.advance());
  }
  assert.deepEqual(a, b);

  const direct = make();
  const sequential = make();
  const expected = [sequential.current()];
  for (let i = 0; i < 120; i += 1) expected.push(sequential.advance());
  for (let tick = 0; tick < expected.length; tick += 1) {
    assert.deepEqual(direct.at(tick), expected[tick], `tick ${tick}`);
  }
});

test("reset and seek are deterministic", () => {
  const playback = new ReplayPlayback(THREE_MINUTES, { tickMs: 1_000, speed: 60 });
  playback.seek(2);
  assert.equal(playback.tickIndex, 2);
  playback.reset();
  assert.equal(playback.tickIndex, 0);
  assert.equal(playback.current().priceUsd, 1);
  playback.seek(99);
  assert.equal(playback.tickIndex, 3);
  playback.seek(-5);
  assert.equal(playback.tickIndex, 0);
  assert.throws(() => playback.seek(1.5), RangeError);
  assert.throws(() => playback.seek(Number.NaN), RangeError);
});

test("default acceleration is 5s per tick at 480×, so a 24h window is 36 rounds", () => {
  const day = series(
    Array.from({ length: 1440 }, (_, i) =>
      candle({ timestamp: T0 + i * 60, close: 1 + i / 10_000 }),
    ),
  );
  const playback = new ReplayPlayback(day);
  assert.equal(playback.tickMs, DEFAULT_REPLAY_TICK_MS);
  assert.equal(playback.speed, DEFAULT_REPLAY_SPEED);
  assert.equal(playback.marketTimePerTickMs, 2_400_000); // 40 minutes
  assert.equal(playback.totalTicks, 36);
});

test("validation rejects a series that would make prices untrustworthy", () => {
  assert.throws(() => validateReplaySeries(series([])), RangeError);
  assert.throws(
    () =>
      validateReplaySeries(
        series([
          candle({ timestamp: T0 + 60, close: 1 }),
          candle({ timestamp: T0, close: 2 }),
        ]),
      ),
    RangeError,
  );
  assert.throws(
    () => validateReplaySeries(series([candle(), candle()])),
    RangeError,
  );
  assert.throws(() => validateReplaySeries(series([candle({ close: 0 })])), RangeError);
  assert.throws(() => validateReplaySeries(series([candle({ close: Number.NaN })])), TypeError);
  assert.throws(() => validateReplaySeries(series([candle({ high: 0.5, low: 0.9 })])), RangeError);
  assert.throws(() => validateReplaySeries(series([candle({ volume: -1 })])), RangeError);
  assert.throws(
    () => validateReplaySeries(series([candle()], { candleIntervalMs: 0 })),
    RangeError,
  );
  assert.throws(() => validateReplaySeries(series([candle()], { symbol: "" })), TypeError);

  assert.throws(
    () => new ReplayPlayback(THREE_MINUTES, { tickMs: 0 }),
    RangeError,
  );
  assert.throws(
    () => new ReplayPlayback(THREE_MINUTES, { speed: -1 }),
    RangeError,
  );
});

test("a one-candle series is valid and finishes on its first tick", () => {
  const single = series([candle({ close: 2.5 })]);
  const playback = new ReplayPlayback(single, { tickMs: 1_000, speed: 60 });
  assert.equal(playback.totalTicks, 1);
  assert.equal(playback.current().priceUsd, 2.5);
  assert.equal(playback.current().complete, false);
  const done = playback.advance();
  assert.equal(done.complete, true);
  assert.equal(done.scenarioTimeMs, (T0 + 60) * 1000);
});
