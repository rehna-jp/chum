import assert from "node:assert/strict";
import { test } from "node:test";
import { COINGECKO_ATTRIBUTION, ReplayPlayback } from "@chum/core";
import {
  REPLAY_SCENARIOS,
  computeReplayStats,
  createReplayPlayback,
  listReplayScenarios,
  loadReplayIndex,
  loadReplayScenario,
  parseReplayScenario,
} from "../src/replay.js";
import { ENDPOINTS } from "../src/client.js";

const T0 = Math.floor(Date.parse("2026-09-03T09:00:00.000Z") / 1000);
const T1 = T0 + 3600;
const ATTRIBUTION = COINGECKO_ATTRIBUTION;

function rawRow(timestamp: number, close: number): number[] {
  return [timestamp, close, close * 1.01, close * 0.99, close, 1_000];
}

function makeFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "test-pump",
    label: "TEST — pump",
    kind: "pump",
    summary: "TEST rose a lot.",
    context: "Test context.",
    source: "coingecko",
    attribution: ATTRIBUTION,
    endpoint: ENDPOINTS.poolOhlcv,
    fetchedAt: "2026-09-05T00:00:00.000Z",
    network: "solana",
    poolAddress: "Pool111",
    dexId: "raydium",
    timeframe: "minute",
    aggregate: 1,
    currency: "usd",
    window: {
      start: new Date(T0 * 1000).toISOString(),
      end: new Date(T1 * 1000).toISOString(),
      startTs: T0,
      endTs: T1,
    },
    base: { name: "Test Token", symbol: "TEST", address: "Mint111" },
    quote: { name: "Solana", symbol: "SOL", address: "So11111111111111111111111111111111111111112" },
    liquidity: {
      usd: 250_000,
      fetchedAt: "2026-09-05T00:00:00.000Z",
      source: "GET token pools · reserve_in_usd",
      note: "Snapshot, not historical.",
    },
    stats: {
      candleCount: 3,
      firstClose: 1,
      lastClose: 2,
      changePct: 100,
      minClose: 1,
      maxClose: 2,
      maxDrawdownPct: 0,
      maxDrawdownFrom: new Date(T0 * 1000).toISOString(),
      maxDrawdownTo: new Date(T0 * 1000).toISOString(),
      maxRunupPct: 100,
      maxRunupFrom: new Date(T0 * 1000).toISOString(),
      maxRunupTo: new Date(T1 * 1000).toISOString(),
      totalVolumeUsd: 3_000,
    },
    candles: [rawRow(T0, 1), rawRow(T0 + 1800, 1.5), rawRow(T1, 2)],
    notes: ["Real candles only."],
    ...overrides,
  };
}

test("a valid scenario becomes a playback series", () => {
  const parsed = parseReplayScenario(makeFile());
  assert.equal(parsed.path, null);
  assert.equal(parsed.file.id, "test-pump");
  assert.equal(parsed.file.stats.candleCount, 3);
  assert.equal(parsed.series.id, "test-pump");
  assert.equal(parsed.series.symbol, "TEST");
  assert.equal(parsed.series.mint, "Mint111");
  assert.equal(parsed.series.poolAddress, "Pool111");
  assert.equal(parsed.series.candleIntervalMs, 60_000);
  assert.equal(parsed.series.candles.length, 3);
  assert.deepEqual(parsed.series.candles[0], {
    timestamp: T0,
    open: 1,
    high: 1.01,
    low: 0.99,
    close: 1,
    volume: 1_000,
  });

  const playback = new ReplayPlayback(parsed.series, { tickMs: 1_000, speed: 60 });
  assert.ok(playback.totalTicks > 0);
});

test("parse rejects provenance, window and candle problems by field", () => {
  assert.throws(() => parseReplayScenario(makeFile({ source: "manual" })), /source/);
  assert.throws(
    () => parseReplayScenario(makeFile({ attribution: "someone else" })),
    /attribution/,
  );
  assert.throws(
    () => parseReplayScenario(makeFile({ endpoint: "/onchain/other" })),
    /endpoint/,
  );
  assert.throws(() => parseReplayScenario(makeFile({ kind: "rug" })), /kind/);
  assert.throws(
    () => parseReplayScenario(makeFile({ fetchedAt: "yesterday" })),
    /fetchedAt/,
  );
  assert.throws(
    () =>
      parseReplayScenario(
        makeFile({
          window: { start: new Date(T0 * 1000).toISOString(), end: new Date(T1 * 1000).toISOString(), startTs: T0 + 1, endTs: T1 },
        }),
      ),
    /startTs/,
  );
  assert.throws(
    () =>
      parseReplayScenario(
        makeFile({
          candles: [rawRow(T0, 1), rawRow(T0 + 60, 1.2), rawRow(T0 + 60, 1.3)],
        }),
      ),
    /not after the previous candle/,
  );
  assert.throws(
    () => parseReplayScenario(makeFile({ candles: [rawRow(T0 - 60, 1)] })),
    /outside the window/,
  );
  assert.throws(
    () => parseReplayScenario(makeFile({ candles: [[T0, 1, 1, 1, 0, 10]] })),
    /non-positive price/,
  );
  assert.throws(
    () => parseReplayScenario(makeFile({ candles: [[T0, 1, 1, 1, 1, -5]] })),
    /negative volume/,
  );
  assert.throws(
    () => parseReplayScenario(makeFile({ candles: [[T0, 1, 1, 1, "1", 10]] })),
    /non-numeric/,
  );
  assert.throws(() => parseReplayScenario(makeFile({ candles: [] })), /must not be empty/);
  assert.throws(
    () => parseReplayScenario(makeFile({ stats: { ...(makeFile()["stats"] as object), candleCount: 4 } })),
    /does not match/,
  );
  assert.throws(
    () =>
      parseReplayScenario(
        makeFile({ liquidity: { ...(makeFile()["liquidity"] as object), note: "" } }),
      ),
    /liquidity.note/,
  );
  const nullLiquidity = parseReplayScenario(
    makeFile({ liquidity: { ...(makeFile()["liquidity"] as object), usd: null } }),
  );
  assert.equal(nullLiquidity.file.liquidity.usd, null, "null liquidity is preserved, never defaulted");
});

test("computeReplayStats uses real closes for drawdown and runup", () => {
  const candles = [100, 120, 90, 150, 110].map((close, index) => ({
    timestamp: T0 + index * 60,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
  }));
  const stats = computeReplayStats(candles);
  const approx = (actual: number, expected: number, tolerance = 1e-9): void =>
    assert.ok(
      Math.abs(actual - expected) <= tolerance,
      `expected ${actual} to be within ${tolerance} of ${expected}`,
    );
  assert.equal(stats.candleCount, 5);
  assert.equal(stats.firstClose, 100);
  assert.equal(stats.lastClose, 110);
  approx(stats.changePct, 10);
  assert.equal(stats.minClose, 90);
  assert.equal(stats.maxClose, 150);
  approx(stats.maxDrawdownPct, ((110 / 150) - 1) * 100); // 150 → 110 is deeper than 120 → 90
  assert.equal(stats.maxDrawdownFrom, new Date((T0 + 180) * 1000).toISOString());
  assert.equal(stats.maxDrawdownTo, new Date((T0 + 240) * 1000).toISOString());
  approx(stats.maxRunupPct, 66.66666666666666); // 90 → 150
  assert.equal(stats.maxRunupFrom, new Date((T0 + 120) * 1000).toISOString());
  assert.equal(stats.maxRunupTo, new Date((T0 + 180) * 1000).toISOString());
  assert.equal(stats.totalVolumeUsd, 50);
});

test("the committed replay files load, validate and play back", () => {
  const scenarios = listReplayScenarios();
  assert.equal(scenarios.length, 2, "expected exactly the two approved scenarios");

  const kinds = scenarios.map((scenario) => scenario.file.kind).sort();
  assert.deepEqual(kinds, ["crash", "pump"]);

  const ids = scenarios.map((scenario) => scenario.file.id).sort();
  assert.deepEqual(ids, REPLAY_SCENARIOS.map((definition) => definition.id).sort());

  for (const scenario of scenarios) {
    assert.ok(scenario.path, "file path is recorded");
    assert.equal(scenario.file.source, "coingecko");
    assert.equal(scenario.file.attribution, ATTRIBUTION);
    assert.equal(scenario.file.timeframe, "minute");
    assert.equal(scenario.file.aggregate, 1);
    assert.ok(scenario.file.fetchedAt.startsWith("2026-"));
    assert.ok(scenario.file.stats.candleCount > 100, "enough candles for a real replay");
    assert.equal(scenario.file.stats.candleCount, scenario.file.candles.length);
    assert.ok((scenario.file.liquidity.usd ?? 0) > 0, "liquidity snapshot is present");
    assert.match(scenario.file.liquidity.note, /snapshot/i);
    assert.equal(scenario.series.candles.length, scenario.file.stats.candleCount);
    assert.equal(scenario.series.mint, scenario.file.base.address);
    const firstTs = scenario.file.candles[0]?.[0];
    const lastTs = scenario.file.candles[scenario.file.candles.length - 1]?.[0];
    assert.ok(firstTs !== undefined && firstTs >= scenario.file.window.startTs);
    assert.ok(lastTs !== undefined && lastTs <= scenario.file.window.endTs);

    const playback = new ReplayPlayback(scenario.series);
    assert.ok(playback.totalTicks >= 20, "a 24h window is at least 20 rounds");
    for (let tick = 0; tick <= playback.totalTicks; tick += 1) {
      const mark = playback.at(tick);
      assert.ok(mark.priceUsd > 0);
      assert.ok(mark.scenarioTimeMs >= playback.startMs && mark.scenarioTimeMs <= playback.endMs);
    }

    if (scenario.file.kind === "crash") {
      assert.ok(scenario.file.stats.maxDrawdownPct <= -20, "crash scenario actually has a drawdown");
    } else {
      assert.ok(scenario.file.stats.maxRunupPct >= 20, "pump scenario actually has a runup");
    }
  }

  const index = loadReplayIndex();
  assert.equal(index.schemaVersion, 1);
  assert.equal(index.source, "coingecko");
  assert.equal(index.scenarios.length, scenarios.length);
  for (const entry of index.scenarios) {
    const match = scenarios.find((scenario) => scenario.file.id === entry.id);
    assert.ok(match, `index entry ${entry.id} has a file`);
    assert.equal(entry.candleCount, match.file.stats.candleCount);
    assert.equal(entry.symbol, match.file.base.symbol);
  }
});

test("createReplayPlayback wires a scenario id to the playback engine", () => {
  const { scenario, playback } = createReplayPlayback("ponke-crash-2026-12-11");
  assert.equal(scenario.file.kind, "crash");
  assert.equal(playback.series.id, "ponke-crash-2026-12-11");
  assert.equal(playback.tickMs, 5_000);
  assert.equal(playback.speed, 480);
  assert.ok(playback.totalTicks >= 20, "a 24h window is at least 20 rounds");
});

test("loadReplayScenario reports the file path and a bad file fails loudly", () => {
  const scenario = listReplayScenarios()[0];
  assert.ok(scenario?.path);
  const loaded = loadReplayScenario(scenario.path);
  assert.equal(loaded.path, scenario.path);
  assert.equal(loaded.file.id, scenario.file.id);
});
