import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFill,
  createPortfolio,
  markPortfolio,
  type Portfolio,
  type TokenMark,
} from "../src/portfolio.js";
import { buildRiskReport } from "../src/risk-report.js";

const TS1 = "2026-12-14T00:00:00.000Z";
const TS2 = "2026-12-14T00:40:00.000Z";
const TS3 = "2026-12-14T01:20:00.000Z";

function approx(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

function buy(
  portfolio: Portfolio,
  mint: string,
  sizeUsd: number,
  mark: TokenMark,
  timestamp = mark.timestamp ?? TS1,
): Portfolio {
  const res = applyFill(portfolio, { mint, side: "buy", sizeUsd, mark, timestamp });
  assert.equal(res.ok, true, res.ok ? "" : res.rejection.message);
  return res.ok ? res.portfolio : portfolio;
}

function sell(
  portfolio: Portfolio,
  mint: string,
  sizeUsd: number,
  mark: TokenMark,
  timestamp = mark.timestamp ?? TS1,
): Portfolio {
  const res = applyFill(portfolio, { mint, side: "sell", sizeUsd, mark, timestamp });
  assert.equal(res.ok, true, res.ok ? "" : res.rejection.message);
  return res.ok ? res.portfolio : portfolio;
}

test("flat portfolio produces zero slippage, zero concentration, and honest cash takeaway", () => {
  const p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  const finalMark = markPortfolio(p, {});

  const report = buildRiskReport({
    portfolio: p,
    finalMark,
    outcome: { status: "eliminated", eliminatedRound: 12 },
  });

  assert.equal(report.playerId, "p1");
  assert.equal(report.fillCount, 0);
  assert.equal(report.slippage.totalSlippageUsd, 0);
  assert.equal(report.slippage.totalSlippagePctOfBankroll, 0);
  assert.equal(report.slippage.totalFeeUsd, 0);
  assert.equal(report.largestConcentration.mint, null);
  assert.equal(report.largestConcentration.peakConcentrationPct, 0);
  assert.equal(report.largestConcentration.liquidityUsd, null);
  assert.equal(report.largestConcentration.basis, "none");
  assert.deepEqual(report.liquidityExposure, []);
  assert.equal(report.maxPoolSharePct, 0);
  assert.equal(report.decisions.best, null);
  assert.equal(report.decisions.worst, null);
  assert.equal(report.decisions.evaluatedCount, 0);
  assert.match(report.takeaway, /No trades placed/);
  assert.match(report.takeaway, /eliminated at round 12/);
  assert.ok(report.slippage.assumption.length > 10);
  assert.ok(report.largestConcentration.assumption.length > 10);
  assert.ok(report.liquidityExposureAssumption.length > 10);
  assert.ok(report.decisions.assumption.length > 10);
});

test("round-trip at unchanged price reconciles slippage, fees, closed exposure, and peak concentration", () => {
  const markA: TokenMark = {
    mint: "MintA",
    midPrice: 1,
    liquidityUsd: 100_000,
    source: "coingecko:replay",
    timestamp: TS1,
  };

  let p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  p = buy(p, "MintA", 1_000, markA, TS1);
  // Sell all 1,000 units (mid value = $1,000)
  p = sell(p, "MintA", 1_000, { ...markA, timestamp: TS2 }, TS2);

  const finalMark = markPortfolio(p, { MintA: { ...markA, timestamp: TS2 } });
  const report = buildRiskReport({
    portfolio: p,
    finalMark,
    symbolsByMint: { MintA: "PONKE" },
  });

  // Entry slippage: $20.00, entry fee: $3.06; Exit slippage: $19.607843..., exit fee: $2.941176...
  const expectedExecSlip = 20 + (1_000 * 1_000) / 51_000;
  const expectedFees = 1_020 * 0.003 + (1_000 - (1_000 * 1_000) / 51_000) * 0.003;
  const expectedCost = expectedExecSlip + expectedFees;
  approx(report.slippage.executedSlippageUsd, expectedExecSlip, 1e-6);
  assert.equal(report.slippage.liquidationSlippageUsd, 0);
  approx(report.slippage.totalSlippageUsd, expectedExecSlip, 1e-6);
  approx(report.slippage.totalSlippagePctOfBankroll, (expectedExecSlip / 10_000) * 100, 1e-6);
  approx(report.slippage.totalExecutionCostUsd, expectedCost, 1e-6);
  approx(report.finalPnlUsd, -expectedCost, 1e-6);

  // Closed before game end, so finalConcentrationPct is 0, but peakConcentrationPct reflects the open position!
  assert.equal(report.largestConcentration.mint, "MintA");
  assert.equal(report.largestConcentration.symbol, "PONKE");
  assert.equal(report.largestConcentration.liquidityUsd, 100_000);
  assert.equal(report.largestConcentration.basis, "peak_during_game");
  assert.equal(report.largestConcentration.finalConcentrationPct, 0);
  assert.ok(report.largestConcentration.peakConcentrationPct > 9);
  assert.ok(report.largestConcentration.peakConcentrationPct < 10.5);

  // Closed position appears in liquidityExposure with 1% peak pool share and 0 final pool share
  assert.equal(report.liquidityExposure.length, 1);
  const exp = report.liquidityExposure[0]!;
  assert.equal(exp.status, "closed");
  approx(exp.peakPoolSharePct, 1, 1e-6);
  assert.equal(exp.finalPoolSharePct, 0);
  assert.equal(exp.finalUnits, 0);

  // One losing sell -> worst is that sell, best is null
  assert.equal(report.decisions.best, null);
  assert.ok(report.decisions.worst !== null);
  assert.equal(report.decisions.worst.kind, "realized_sell");
  approx(report.decisions.worst.pnlUsd, report.finalPnlUsd, 1e-6);
  approx(
    report.decisions.totalRealizedPnlUsd + report.decisions.totalMarkedPnlUsd,
    report.finalPnlUsd,
    1e-6,
  );
});

test("multi-token portfolio ranks best realized decision vs worst marked open position", () => {
  const deepA: TokenMark = {
    mint: "MintDeep",
    midPrice: 2,
    liquidityUsd: 400_000,
    source: "coingecko",
    timestamp: TS1,
  };
  const thinB: TokenMark = {
    mint: "MintThin",
    midPrice: 1,
    liquidityUsd: 60_000,
    source: "coingecko",
    timestamp: TS1,
  };

  let p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  p = buy(p, "MintDeep", 2_000, deepA, TS1);
  p = buy(p, "MintThin", 2_500, thinB, TS1);

  const m1 = markPortfolio(p, [deepA, thinB]);

  // Deep rises +50% -> sell all 1000 units (mid = $3,000). Thin drops -40% -> keep open.
  const deepAUp: TokenMark = { ...deepA, midPrice: 3, timestamp: TS2 };
  const thinBDown: TokenMark = { ...thinB, midPrice: 0.6, timestamp: TS2 };
  p = sell(p, "MintDeep", 3_000, deepAUp, TS2);

  const m2 = markPortfolio(p, [deepAUp, thinBDown]);

  // Thin recovers slightly at end to $0.70
  const thinBEnd: TokenMark = { ...thinB, midPrice: 0.7, timestamp: TS3 };
  const finalMark = markPortfolio(p, [deepAUp, thinBEnd]);

  const report = buildRiskReport({
    portfolio: p,
    finalMark,
    markHistory: [m1, m2],
    symbolsByMint: { MintDeep: "DEEP", MintThin: "THIN" },
  });

  // Realized + marked must equal final PnL
  approx(
    report.decisions.totalRealizedPnlUsd + report.decisions.totalMarkedPnlUsd,
    report.finalPnlUsd,
    1e-6,
  );
  assert.equal(report.decisions.evaluatedCount, 2);
  assert.equal(report.decisions.best?.kind, "realized_sell");
  assert.equal(report.decisions.best?.symbol, "DEEP");
  assert.ok((report.decisions.best?.pnlUsd ?? 0) > 800);

  assert.equal(report.decisions.worst?.kind, "marked_position");
  assert.equal(report.decisions.worst?.symbol, "THIN");
  assert.ok((report.decisions.worst?.pnlUsd ?? 0) < -500);

  // Largest pool share is THIN (2500 / 60000 = 4.1667%), sorted first
  assert.equal(report.liquidityExposure.length, 2);
  assert.equal(report.liquidityExposure[0]?.symbol, "THIN");
  approx(report.liquidityExposure[0]?.peakPoolSharePct ?? 0, (2_500 / 60_000) * 100, 1e-6);
  assert.equal(report.liquidityExposure[0]?.status, "open");
  assert.equal(report.liquidityExposure[1]?.symbol, "DEEP");
  assert.equal(report.liquidityExposure[1]?.status, "closed");
});

test("stacked buys past 5% single-trade cap surface pool-share and slippage warning in takeaway", () => {
  const thin: TokenMark = {
    mint: "MintThin",
    midPrice: 1,
    liquidityUsd: 100_000,
    source: "coingecko:replay",
    timestamp: TS1,
  };

  let p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  // Two buys of $4,000 each (each below the $5,000 5% single-trade cap -> $8,000 total = 8% of pool!)
  p = buy(p, "MintThin", 4_000, thin, TS1);
  p = buy(p, "MintThin", 4_000, { ...thin, timestamp: TS2 }, TS2);

  const finalMark = markPortfolio(p, { MintThin: { ...thin, timestamp: TS3 } });
  const report = buildRiskReport({
    portfolio: p,
    finalMark,
    symbolsByMint: { MintThin: "THIN" },
  });

  approx(report.maxPoolSharePct, 8, 1e-6);
  assert.equal(report.largestConcentration.basis, "open_at_end");
  assert.ok(report.slippage.liquidationSlippageUsd > 0);
  assert.ok(report.slippage.totalSlippageUsd > report.slippage.executedSlippageUsd);
  assert.match(report.takeaway, /8\.00% of pool liquidity/);
  assert.match(report.takeaway, /THIN/);
});

test("unpriceable open position is surfaced in liquidityExposure and takeaway", () => {
  const live: TokenMark = {
    mint: "MintDead",
    midPrice: 1,
    liquidityUsd: 100_000,
    source: "coingecko",
    timestamp: TS1,
  };
  let p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  p = buy(p, "MintDead", 1_000, live, TS1);

  const finalMark = markPortfolio(p, {});
  const report = buildRiskReport({
    portfolio: p,
    finalMark,
    symbolsByMint: { MintDead: "DEAD" },
  });

  assert.deepEqual(report.unpricedMints, ["MintDead"]);
  assert.equal(report.liquidityExposure.length, 1);
  assert.equal(report.liquidityExposure[0]?.status, "unpriceable");
  assert.match(report.takeaway, /unpriceable position \(DEAD\)/);
  assert.match(report.takeaway, /marked to \$0/);
});

test("buildRiskReport rejects mismatched playerId or invalid bankroll", () => {
  const p = createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000 });
  const other = createPortfolio({ playerId: "p2", joinIndex: 1, startingBankrollUsd: 10_000 });
  const otherMark = markPortfolio(other, {});

  assert.throws(() => buildRiskReport({ portfolio: p, finalMark: otherMark }), TypeError);
  assert.throws(
    () =>
      buildRiskReport({
        portfolio: { ...p, startingBankrollUsd: 0 },
        finalMark: markPortfolio(p, {}),
      }),
    RangeError,
  );
});
