import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFill,
  createPortfolio,
  indexMarks,
  isMarkPriceable,
  markPortfolio,
  quoteExit,
  type CreatePortfolioInput,
  type Portfolio,
  type TokenMark,
} from "../src/portfolio.js";
import { priceFill } from "../src/fills.js";

const TS = "2026-12-13T00:00:00.000Z";

function mark(overrides: Partial<TokenMark> = {}): TokenMark {
  return {
    mint: "A",
    midPrice: 1,
    liquidityUsd: 100_000,
    source: "coingecko",
    timestamp: TS,
    ...overrides,
  };
}

function portfolio(overrides: Partial<CreatePortfolioInput> = {}): Portfolio {
  return createPortfolio({ playerId: "p1", joinIndex: 0, startingBankrollUsd: 10_000, ...overrides });
}

function approx(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

const BUY_1000 = {
  mint: "A",
  side: "buy" as const,
  sizeUsd: 1_000,
  mark: mark(),
  timestamp: TS,
};

test("createPortfolio starts flat with the full bankroll in cash", () => {
  const p = portfolio();
  assert.equal(p.cashUsd, 10_000);
  assert.deepEqual(p.positions, {});
  assert.deepEqual(p.fills, []);
  assert.equal(p.startingBankrollUsd, 10_000);
  assert.equal(p.joinIndex, 0);

  assert.throws(() => portfolio({ playerId: "" }), TypeError);
  assert.throws(() => portfolio({ joinIndex: -1 }), RangeError);
  assert.throws(() => portfolio({ joinIndex: 1.5 }), RangeError);
  assert.throws(() => portfolio({ startingBankrollUsd: 0 }), RangeError);
  assert.throws(() => portfolio({ startingBankrollUsd: Number.NaN }), RangeError);
});

test("a buy costs slippage and fee on top of the notional and records the fill", () => {
  const result = applyFill(portfolio(), BUY_1000);
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const { portfolio: next, fill } = result;

  // s/R = 1,000 / 50,000 = 2% impact; total = 1,000 × 1.02 × 1.003.
  approx(fill.totalUsd, 1_023.06);
  approx(fill.slippageUsd, 20);
  approx(fill.feeUsd, 3.06);
  assert.equal(fill.mint, "A");
  assert.equal(fill.side, "buy");
  assert.equal(fill.units, 1_000);
  assert.equal(fill.realizedPnlUsd, 0);
  approx(fill.costBasisUsd, 1_023.06);
  approx(fill.cashAfterUsd, 8_976.94);
  assert.equal(fill.source, "coingecko");
  assert.equal(fill.timestamp, TS);

  approx(next.cashUsd, 8_976.94);
  assert.deepEqual(next.positions.A, { mint: "A", units: 1_000, costBasisUsd: fill.totalUsd });
  assert.equal(next.fills.length, 1);
  assert.equal(next.fills[0], fill);
});

test("applying a fill does not mutate the portfolio it was given", () => {
  const p = portfolio();
  const snapshot = structuredClone(p);
  const result = applyFill(p, BUY_1000);
  assert.equal(result.ok, true);
  assert.deepEqual(p, snapshot);
});

test("a buy larger than the cash balance is rejected with the limit", () => {
  // $1,950 is inside the 5% position cap for a $100k pool, but costs $2,032.13
  // once slippage and the fee are added, which is more than the $2,000 bankroll.
  const result = applyFill(portfolio({ startingBankrollUsd: 2_000 }), {
    ...BUY_1000,
    sizeUsd: 1_950,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.rejection.code, "INSUFFICIENT_CASH");
  assert.equal(result.rejection.limitUsd, 2_000);
  approx(result.rejection.requestedUsd ?? 0, 2_032.12815);
  assert.match(result.rejection.message, /\$2,000/);
});

test("spending the whole balance is allowed and never leaves negative cash", () => {
  const p = portfolio({ startingBankrollUsd: 1_000 });
  // feeRate 0 and an enormous pool: the buy costs 1,000 + 2e-12, inside tolerance.
  const result = applyFill(p, {
    mint: "A",
    side: "buy",
    sizeUsd: 1_000,
    mark: mark({ liquidityUsd: 1e18 }),
    feeRate: 0,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.portfolio.cashUsd, 0);
  assert.ok(!(result.fill.cashAfterUsd < 0));
  approx(result.portfolio.positions.A?.units ?? 0, 1_000);

  // The same trade over a pool where impact is 1e-6 costs $0.001 extra: rejected.
  const over = applyFill(p, {
    mint: "A",
    side: "buy",
    sizeUsd: 1_000,
    mark: mark({ liquidityUsd: 2_000_000_000 }),
    feeRate: 0,
  });
  assert.equal(over.ok, false);
  if (over.ok) return;
  assert.equal(over.rejection.code, "INSUFFICIENT_CASH");
});

test("fill-engine rejections pass through to the player", () => {
  const tooBig = applyFill(portfolio(), { ...BUY_1000, sizeUsd: 6_000 });
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) assert.equal(tooBig.rejection.code, "POSITION_CAP");

  const noLiquidity = applyFill(portfolio(), {
    ...BUY_1000,
    mark: mark({ liquidityUsd: 0 }),
  });
  assert.equal(noLiquidity.ok, false);
  if (!noLiquidity.ok) assert.equal(noLiquidity.rejection.code, "INSUFFICIENT_LIQUIDITY");

  const noPrice = applyFill(portfolio(), { ...BUY_1000, mark: mark({ midPrice: 0 }) });
  assert.equal(noPrice.ok, false);
  if (!noPrice.ok) assert.equal(noPrice.rejection.code, "INVALID_MID_PRICE");

  const wrongMint = applyFill(portfolio(), { ...BUY_1000, mark: mark({ mint: "B" }) });
  assert.equal(wrongMint.ok, false);
  if (!wrongMint.ok) assert.equal(wrongMint.rejection.code, "MISSING_MARK");
});

test("a partial sell releases cost basis pro rata and realises the difference", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  // Price doubles; sell $1,000 of notional, i.e. 500 of the 1,000 units held.
  const result = applyFill(buy.portfolio, {
    mint: "A",
    side: "sell",
    sizeUsd: 1_000,
    mark: mark({ midPrice: 2 }),
    timestamp: TS,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const { fill, portfolio: next } = result;
  approx(fill.totalUsd, 977.4509803921568);
  approx(fill.units, 500);
  assert.equal(fill.side, "sell");
  approx(fill.costBasisUsd, buy.fill.costBasisUsd / 2);
  approx(fill.realizedPnlUsd, fill.totalUsd - fill.costBasisUsd);
  approx(fill.realizedPnlUsd, 465.9209803921569);
  approx(next.cashUsd, 9_954.390980392158);
  assert.equal(next.positions.A?.units, 500);
  approx(next.positions.A?.costBasisUsd ?? 0, buy.fill.costBasisUsd / 2);
  assert.equal(next.fills.length, 2);
});

test("selling the whole position closes it and releases all cost basis", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const result = applyFill(buy.portfolio, { ...BUY_1000, side: "sell" });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.deepEqual(result.portfolio.positions, {});
  // Round-tripping at an unchanged price loses the spread in both directions:
  // 20 + 3.06 on the way in, 19.607843… + 2.941176… on the way out.
  approx(result.fill.realizedPnlUsd, -45.60901960784204);
  approx(result.portfolio.cashUsd, 9_954.390980392158);
  approx(result.portfolio.cashUsd, 10_000 - 45.60901960784204);
});

test("selling more than is held is rejected with the sellable size", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const result = applyFill(buy.portfolio, { ...BUY_1000, side: "sell", sizeUsd: 1_001 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.rejection.code, "INSUFFICIENT_POSITION");
  assert.equal(result.rejection.limitUsd, 1_000);
  assert.match(result.rejection.message, /1,000/);

  const none = applyFill(portfolio(), { ...BUY_1000, side: "sell" });
  assert.equal(none.ok, false);
  if (none.ok) return;
  assert.equal(none.rejection.code, "INSUFFICIENT_POSITION");
  assert.equal(none.rejection.limitUsd, 0);
});

test("rejected orders leave the portfolio untouched", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const before = structuredClone(buy.portfolio);
  const rejected = applyFill(buy.portfolio, { ...BUY_1000, side: "sell", sizeUsd: 50_000 });
  assert.equal(rejected.ok, false);
  assert.deepEqual(buy.portfolio, before);
});

test("the exit mark uses the same sell formula as the fill engine", () => {
  const units = 5_000; // exactly the 5% position cap
  const exit = quoteExit(units, mark());
  const fill = priceFill({ side: "sell", sizeUsd: units, midPrice: 1, liquidityUsd: 100_000, timestamp: TS });
  assert.equal(fill.ok, true);
  if (!fill.ok || !exit) return;

  approx(exit.exitValueUsd, fill.receipt.totalUsd);
  approx(exit.effectivePrice, fill.receipt.effectivePrice);
  approx(exit.slippageUsd, fill.receipt.slippageUsd);
  approx(exit.slippagePct, fill.receipt.slippagePct);
  approx(exit.feeUsd, fill.receipt.feeUsd);
  approx(exit.liquiditySharePct, fill.receipt.liquiditySharePct);
});

test("quoteExit returns null when the position or the pool cannot be priced", () => {
  assert.equal(quoteExit(0, mark()), null);
  assert.equal(quoteExit(-5, mark()), null);
  assert.equal(quoteExit(Number.NaN, mark()), null);
  assert.equal(quoteExit(100, undefined), null);
  assert.equal(quoteExit(100, mark({ midPrice: 0 })), null);
  assert.equal(quoteExit(100, mark({ liquidityUsd: 0 })), null);
  assert.equal(quoteExit(100, mark({ liquidityUsd: Number.POSITIVE_INFINITY })), null);
  assert.throws(() => quoteExit(100, mark(), 1), RangeError);
  assert.throws(() => quoteExit(100, mark(), -0.1), RangeError);
});

test("isMarkPriceable and indexMarks gate the marks the server passes in", () => {
  assert.equal(isMarkPriceable(mark()), true);
  assert.equal(isMarkPriceable(undefined), false);
  assert.equal(isMarkPriceable(mark({ midPrice: Number.NaN })), false);
  assert.equal(isMarkPriceable(mark({ liquidityUsd: -1 })), false);

  assert.deepEqual(indexMarks([mark({ mint: "A" }), mark({ mint: "B" })]), {
    A: mark({ mint: "A" }),
    B: mark({ mint: "B" }),
  });
});

test("a flat portfolio is marked at cash with zero PnL", () => {
  const marked = markPortfolio(portfolio(), []);
  assert.equal(marked.cashUsd, 10_000);
  assert.equal(marked.positionsExitValueUsd, 0);
  assert.equal(marked.equityUsd, 10_000);
  assert.equal(marked.pnlUsd, 0);
  assert.equal(marked.pnlPct, 0);
  assert.deepEqual(marked.positions, []);
  assert.deepEqual(marked.unpricedMints, []);
});

test("a position is marked to exit value, not to mid", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const marked = markPortfolio(buy.portfolio, [mark()]);
  assert.equal(marked.positions.length, 1);
  const position = marked.positions[0];
  assert.ok(position);

  assert.equal(position.midValueUsd, 1_000);
  approx(position.exitValueUsd, 977.4509803921568);
  approx(position.exitPrice ?? 0, 0.9774509803921568);
  approx(position.exitSlippageUsd, 19.607843137254942);
  approx(position.exitSlippagePct, 1.9607843137254901);
  approx(position.exitFeeUsd, 2.941176470588225);
  assert.equal(position.liquidityUsd, 100_000);
  approx(position.exitShareOfLiquidityPct, 1);
  assert.equal(position.priceable, true);
  assert.equal(position.source, "coingecko");
  assert.equal(position.markTimestamp, TS);
  assert.equal(position.note, undefined);

  approx(marked.positionsMidValueUsd, 1_000);
  approx(marked.positionsExitValueUsd, 977.4509803921568);
  approx(marked.equityUsd, 9_954.390980392158);
  approx(marked.pnlUsd, -45.60901960784213);
  approx(marked.pnlPct, -0.4560901960784213);
  approx(marked.liquidationSlippageUsd, 19.607843137254942);
  approx(marked.liquidationFeeUsd, 2.941176470588225);
  approx(marked.liquidationCostUsd, 22.549019607842167);
  assert.deepEqual(marked.unpricedMints, []);
});

test("exit value is always below mid value, and thinner pools hurt more", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const thin = markPortfolio(buy.portfolio, [mark({ liquidityUsd: 20_000 })]);
  const deep = markPortfolio(buy.portfolio, [mark({ liquidityUsd: 2_000_000 })]);

  const thinPosition = thin.positions[0];
  const deepPosition = deep.positions[0];
  assert.ok(thinPosition && deepPosition);
  assert.ok(thinPosition.exitValueUsd < deepPosition.exitValueUsd);
  assert.ok(deepPosition.exitValueUsd < deepPosition.midValueUsd);
  assert.ok(thinPosition.exitSlippagePct > deepPosition.exitSlippagePct);
  assert.ok(thin.equityUsd < deep.equityUsd, "the same tokens are worth less in a thin pool");
});

test("a bigger position in a thin pool can be worth less than a smaller one in a deep pool", () => {
  const deep = applyFill(
    createPortfolio({ playerId: "deep", joinIndex: 0, startingBankrollUsd: 10_000 }),
    { mint: "A", side: "buy", sizeUsd: 4_800, mark: mark({ liquidityUsd: 10_000_000 }), timestamp: TS },
  );
  const thin = applyFill(
    createPortfolio({ playerId: "thin", joinIndex: 1, startingBankrollUsd: 10_000 }),
    { mint: "A", side: "buy", sizeUsd: 5_000, mark: mark(), timestamp: TS },
  );
  assert.equal(deep.ok && thin.ok, true);
  if (!deep.ok || !thin.ok) return;

  const marks = [
    markPortfolio(deep.portfolio, [mark({ liquidityUsd: 10_000_000 })]),
    markPortfolio(thin.portfolio, [mark()]),
  ];
  const [deepMark, thinMark] = marks;
  assert.ok(deepMark && thinMark);

  // The thin-pool player holds more notional at mid, but is worth less in cash.
  assert.ok(thinMark.positionsMidValueUsd > deepMark.positionsMidValueUsd);
  assert.ok(thinMark.equityUsd < deepMark.equityUsd);
  assert.ok(thinMark.liquidationSlippageUsd > deepMark.liquidationSlippageUsd);
});

test("marking aggregates several positions and prefers exit value in equity", () => {
  const first = applyFill(portfolio(), BUY_1000);
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const second = applyFill(first.portfolio, {
    mint: "B",
    side: "buy",
    sizeUsd: 500,
    mark: mark({ mint: "B", midPrice: 0.5, liquidityUsd: 40_000 }),
    timestamp: TS,
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;

  const marked = markPortfolio(second.portfolio, [
    mark(),
    mark({ mint: "B", midPrice: 0.5, liquidityUsd: 40_000 }),
  ]);

  assert.equal(marked.positions.length, 2);
  assert.deepEqual(marked.positions.map((p) => p.mint), ["A", "B"]);
  approx(marked.positionsMidValueUsd, 1_500);
  approx(
    marked.positionsExitValueUsd,
    marked.positions.reduce((total, p) => total + p.exitValueUsd, 0),
  );
  approx(marked.equityUsd, marked.cashUsd + marked.positionsExitValueUsd);
  approx(marked.pnlUsd, marked.equityUsd - 10_000);
  approx(marked.liquidationCostUsd, marked.liquidationSlippageUsd + marked.liquidationFeeUsd);

  // A record keyed by mint gives exactly the same answer as a list.
  assert.deepEqual(
    markPortfolio(second.portfolio, {
      A: mark(),
      B: mark({ mint: "B", midPrice: 0.5, liquidityUsd: 40_000 }),
    }),
    marked,
  );
  assert.equal(second.portfolio.fills.length, 2);
});

test("marking does not mutate the portfolio", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;
  const snapshot = structuredClone(buy.portfolio);
  markPortfolio(buy.portfolio, [mark()]);
  assert.deepEqual(buy.portfolio, snapshot);
});

test("a position with no mark is marked to zero and flagged, never guessed", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const marked = markPortfolio(buy.portfolio, []);
  const position = marked.positions[0];
  assert.ok(position);
  assert.equal(position.priceable, false);
  assert.equal(position.exitValueUsd, 0);
  assert.equal(position.exitPrice, null);
  assert.equal(position.midPrice, null);
  assert.ok(position.note && /marked to zero/.test(position.note));
  assert.deepEqual(marked.unpricedMints, ["A"]);
  assert.equal(marked.positionsExitValueUsd, 0);
  approx(marked.equityUsd, 8_976.94);
  approx(marked.pnlUsd, -1_023.06);
  approx(position.unrealizedPnlUsd, -position.costBasisUsd);
});

test("a pool with no usable liquidity cannot be sold, so it is marked to zero", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const marked = markPortfolio(buy.portfolio, [mark({ liquidityUsd: 0 })]);
  const position = marked.positions[0];
  assert.ok(position);
  assert.equal(position.priceable, false);
  assert.equal(position.midPrice, 1);
  assert.equal(position.liquidityUsd, null);
  assert.equal(position.exitValueUsd, 0);
  assert.ok(position.note && /liquidity/.test(position.note));
  assert.deepEqual(marked.unpricedMints, ["A"]);
});

test("the fee rate is configurable and lowers the exit value", () => {
  const buy = applyFill(portfolio(), BUY_1000);
  assert.equal(buy.ok, true);
  if (!buy.ok) return;

  const free = markPortfolio(buy.portfolio, [mark()], { feeRate: 0 });
  const paid = markPortfolio(buy.portfolio, [mark()], { feeRate: 0.01 });
  const normal = markPortfolio(buy.portfolio, [mark()]);

  approx(free.positions[0]?.exitFeeUsd ?? -1, 0);
  approx(free.positions[0]?.exitValueUsd ?? 0, 980.3921568627451);
  assert.ok(paid.positionsExitValueUsd < normal.positionsExitValueUsd);
  assert.ok(normal.positionsExitValueUsd < free.positionsExitValueUsd);
  assert.equal(free.positions[0]?.exitSlippagePct, normal.positions[0]?.exitSlippagePct);
  assert.throws(() => markPortfolio(buy.portfolio, [mark()], { feeRate: 1 }), RangeError);
});

test("realised plus unrealised PnL reconciles to the change in equity", () => {
  function check(p: Portfolio, marks: TokenMark[]): void {
    const marked = markPortfolio(p, marks);
    const realized = p.fills.reduce((total, fill) => total + fill.realizedPnlUsd, 0);
    const unrealized = marked.positions.reduce((total, position) => total + position.unrealizedPnlUsd, 0);
    approx(realized + unrealized, marked.equityUsd - p.startingBankrollUsd, 1e-9);
  }

  const marks = [mark(), mark({ mint: "B", midPrice: 0.25, liquidityUsd: 60_000 })];

  const one = applyFill(portfolio(), BUY_1000);
  assert.equal(one.ok, true);
  if (!one.ok) return;
  check(one.portfolio, marks);

  const two = applyFill(one.portfolio, {
    mint: "B",
    side: "buy",
    sizeUsd: 750,
    mark: mark({ mint: "B", midPrice: 0.25, liquidityUsd: 60_000 }),
    timestamp: TS,
  });
  assert.equal(two.ok, true);
  if (!two.ok) return;
  check(two.portfolio, marks);

  const three = applyFill(two.portfolio, {
    mint: "A",
    side: "sell",
    sizeUsd: 400,
    mark: mark({ midPrice: 1.5 }),
    timestamp: TS,
  });
  assert.equal(three.ok, true);
  if (!three.ok) return;
  check(three.portfolio, marks);
});
