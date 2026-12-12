import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEE_RATE,
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
  maxTradeSizeUsd,
  priceFill,
  type FillReceipt,
  type FillRejection,
  type FillRequest,
  type FillResult,
} from "../src/fills.js";

const TS = "2026-12-12T00:00:00.000Z";

const base: FillRequest = {
  side: "buy",
  sizeUsd: 1_000,
  midPrice: 1,
  liquidityUsd: 100_000,
  timestamp: TS,
};

function receiptOf(result: FillResult): FillReceipt {
  if (!result.ok) {
    throw new Error(`expected a priced fill, got rejection ${result.rejection.code}`);
  }
  return result.receipt;
}

function rejectionOf(result: FillResult): FillRejection {
  if (result.ok) throw new Error("expected a rejection, got a priced fill");
  return result.rejection;
}

function approx(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

test("buy: effective price, impact and fee follow spec 6.2", () => {
  const fill = receiptOf(priceFill(base));

  // R = 100,000 / 2 = 50,000; s/R = 0.02
  approx(fill.reserveUsd, 50_000);
  approx(fill.slippagePct, 2);
  approx(fill.priceBeforeFee, 1.02);
  approx(fill.effectivePrice, 1.02306);
  approx(fill.units, 1_000);
  approx(fill.slippageUsd, 20);
  approx(fill.feeUsd, 3.06);
  approx(fill.grossUsd, 1_020);
  approx(fill.totalUsd, 1_023.06);

  assert.equal(fill.sizeUsd, 1_000);
  assert.equal(fill.feeRate, DEFAULT_FEE_RATE);
  assert.equal(fill.liquidityUsd, 100_000);
  approx(fill.positionCapUsd, 5_000);
  approx(fill.liquiditySharePct, 1);
  assert.equal(fill.source, "coingecko");
  assert.equal(fill.timestamp, TS);
});

test("sell: effective price, impact and fee follow spec 6.2", () => {
  const fill = receiptOf(priceFill({ ...base, side: "sell" }));

  // s/(R + s) = 1,000 / 51,000
  const impact = 1_000 / 51_000;
  approx(fill.slippagePct, impact * 100);
  approx(fill.priceBeforeFee, 1 - impact);
  approx(fill.effectivePrice, (1 - impact) * 0.997);
  approx(fill.slippageUsd, 1_000 * impact);
  approx(fill.feeUsd, 1_000 * (1 - impact) * 0.003);
  approx(fill.totalUsd, 1_000 * (1 - impact) * 0.997);
  assert.ok(fill.effectivePrice < fill.midPrice, "a sell must execute below mid");
});

test("fee is configurable and kept separate from price impact", () => {
  const zeroFee = receiptOf(priceFill({ ...base, feeRate: 0 }));
  approx(zeroFee.feeUsd, 0);
  approx(zeroFee.totalUsd, 1_020);
  approx(zeroFee.effectivePrice, zeroFee.priceBeforeFee);
  approx(zeroFee.slippagePct, 2, 1e-12);

  const highFee = receiptOf(priceFill({ ...base, feeRate: 0.01 }));
  approx(highFee.slippagePct, 2, 1e-12);
  approx(highFee.effectivePrice, 1.02 * 1.01);
  approx(highFee.feeUsd, 1_020 * 0.01);
  approx(highFee.totalUsd, 1_030.2);

  const sellHighFee = receiptOf(priceFill({ ...base, side: "sell", feeRate: 0.01 }));
  assert.ok(sellHighFee.effectivePrice < sellHighFee.priceBeforeFee);
});

test("position cap: rejects above 5% of liquidity, allows exactly the cap", () => {
  const atCap = receiptOf(priceFill({ ...base, sizeUsd: 5_000 }));
  approx(atCap.positionCapUsd, 5_000);
  approx(atCap.liquiditySharePct, 5);
  approx(atCap.slippagePct, 10); // s/R = 5,000 / 50,000

  const overCap = rejectionOf(priceFill({ ...base, sizeUsd: 5_000.01 }));
  assert.equal(overCap.code, "POSITION_CAP");
  assert.equal(overCap.requestedUsd, 5_000.01);
  assert.equal(overCap.limitUsd, 5_000);
  assert.match(overCap.message, /5% of pool liquidity/);

  const sellOverCap = rejectionOf(priceFill({ ...base, side: "sell", sizeUsd: 20_000 }));
  assert.equal(sellOverCap.code, "POSITION_CAP");
});

test("tiny trade: impact is near zero and the fee dominates", () => {
  const fill = receiptOf(priceFill({ ...base, sizeUsd: 0.01, liquidityUsd: 1_000_000 }));

  approx(fill.slippagePct, 0.000002); // 0.01 / 500,000 = 2e-8
  approx(fill.effectivePrice, 1.00000002 * 1.003);
  approx(fill.feeUsd, 0.01 * 1.00000002 * 0.003);
  assert.ok(fill.slippageUsd > 0, "impact is small but never negative");
  assert.ok(fill.feeUsd > fill.slippageUsd, "at tiny size the fee dominates");
});

test("huge trade within the cap: max impact is 10% on the buy side", () => {
  const buy = receiptOf(priceFill({ ...base, sizeUsd: 5_000 }));
  approx(buy.slippagePct, 10);
  approx(buy.effectivePrice, 1.1 * 1.003);
  approx(buy.slippageUsd, 500);
  approx(buy.feeUsd, 5_500 * 0.003);
  approx(buy.totalUsd, 5_516.5);

  const sell = receiptOf(priceFill({ ...base, side: "sell", sizeUsd: 5_000 }));
  approx(sell.slippagePct, (5_000 / 55_000) * 100);
  assert.ok(sell.totalUsd < 5_000);
});

test("zero or negative liquidity is rejected, never priced", () => {
  for (const liquidityUsd of [0, -1, Number.NaN]) {
    const rejection = rejectionOf(priceFill({ ...base, liquidityUsd }));
    assert.equal(rejection.code, "INSUFFICIENT_LIQUIDITY");
    assert.equal(rejection.limitUsd, 0);
  }
});

test("missing or invalid inputs are rejected with a reason", () => {
  assert.equal(rejectionOf(priceFill({ ...base, midPrice: 0 })).code, "INVALID_MID_PRICE");
  assert.equal(rejectionOf(priceFill({ ...base, midPrice: Number.NaN })).code, "INVALID_MID_PRICE");
  assert.equal(rejectionOf(priceFill({ ...base, sizeUsd: 0 })).code, "INVALID_SIZE");
  assert.equal(rejectionOf(priceFill({ ...base, sizeUsd: -10 })).code, "INVALID_SIZE");
  assert.equal(rejectionOf(priceFill({ ...base, sizeUsd: Number.POSITIVE_INFINITY })).code, "INVALID_SIZE");
  assert.equal(rejectionOf(priceFill({ ...base, feeRate: -0.1 })).code, "INVALID_FEE");
  assert.equal(rejectionOf(priceFill({ ...base, feeRate: 1 })).code, "INVALID_FEE");
  assert.equal(rejectionOf(priceFill({ ...base, feeRate: Number.NaN })).code, "INVALID_FEE");
  assert.equal(
    rejectionOf(priceFill({ ...base, side: "hold" as FillRequest["side"] })).code,
    "INVALID_SIDE",
  );
});

test("the receipt reconciles to the dollar", () => {
  const buy = receiptOf(priceFill({ ...base, sizeUsd: 3_333 }));
  approx(buy.totalUsd, buy.sizeUsd + buy.slippageUsd + buy.feeUsd, 1e-9);
  approx(buy.grossUsd, buy.sizeUsd + buy.slippageUsd, 1e-9);
  approx(buy.totalUsd, buy.grossUsd + buy.feeUsd, 1e-9);

  const sell = receiptOf(priceFill({ ...base, side: "sell", sizeUsd: 3_333 }));
  approx(sell.totalUsd, sell.sizeUsd - sell.slippageUsd - sell.feeUsd, 1e-9);
  approx(sell.grossUsd, sell.sizeUsd - sell.slippageUsd, 1e-9);
});

test("source and timestamp are recorded on the receipt", () => {
  const fill = receiptOf(
    priceFill({
      ...base,
      source: "/onchain/networks/{network}/tokens/{token_address}/pools",
      timestamp: 1_766_000_000_000,
    }),
  );
  assert.equal(fill.source, "/onchain/networks/{network}/tokens/{token_address}/pools");
  assert.equal(fill.timestamp, new Date(1_766_000_000_000).toISOString());

  const defaulted = receiptOf(priceFill({ ...base, timestamp: undefined }));
  assert.ok(!Number.isNaN(Date.parse(defaulted.timestamp)));
});

test("maxTradeSizeUsd exposes the cap so the UI can show it", () => {
  assert.equal(maxTradeSizeUsd(100_000), 100_000 * MAX_POSITION_FRACTION_OF_LIQUIDITY);
  assert.equal(maxTradeSizeUsd(100_000), 5_000);
  assert.equal(maxTradeSizeUsd(100_000, 0.02), 2_000);
});
