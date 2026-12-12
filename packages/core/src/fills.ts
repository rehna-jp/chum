import {
  DEFAULT_FEE_RATE,
  DEFAULT_PRICE_SOURCE,
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
} from "./config.js";

/** Re-exported so a fill can be priced without importing config separately. */
export { DEFAULT_FEE_RATE, DEFAULT_PRICE_SOURCE, MAX_POSITION_FRACTION_OF_LIQUIDITY };

/**
 * Fill engine — spec 6.2.
 *
 * Pure functions: no network, no clock beyond an optional default timestamp, no
 * global state. Everything a player sees comes from the arguments passed in,
 * which keeps the numbers auditable and the tests deterministic.
 *
 * Model (constant-product approximation, documented as an approximation):
 *   R = liquidityUsd / 2                        (one side of the pool)
 *   buy  effective = mid × (1 + s/R) × (1 + fee)
 *   sell effective = mid × (1 − s/(R + s)) × (1 − fee)
 *
 * `sizeUsd` is the trade notional at the mid price; `units = sizeUsd / mid`.
 * The cash actually moved is `totalUsd`: for a buy it is `sizeUsd` plus slippage
 * and fee, for a sell it is `sizeUsd` minus slippage and fee. The receipt shows
 * both so nothing is hidden behind the mid price.
 */

export type TradeSide = "buy" | "sell";

export interface FillRequest {
  side: TradeSide;
  /** Trade notional in USD at the mid price. Must be > 0. */
  sizeUsd: number;
  /** Mid price in USD per token. Must be > 0. */
  midPrice: number;
  /** Pool reserve in USD (Coingecko `reserve_in_usd`), used as L. Must be > 0. */
  liquidityUsd: number;
  /** Swap fee as a fraction, e.g. 0.003. Defaults to 0.30%. Must be in [0, 1). */
  feeRate?: number;
  /** Where the price came from, e.g. the Coingecko endpoint. Defaults to "coingecko". */
  source?: string;
  /** ISO string, epoch ms, or Date. Defaults to the current time; tests should inject it. */
  timestamp?: string | number | Date;
}

export interface FillReceipt {
  side: TradeSide;
  /** Trade notional at mid, in USD. */
  sizeUsd: number;
  /** Tokens traded: sizeUsd / midPrice. */
  units: number;
  midPrice: number;
  /** Price after price impact, before the fee. */
  priceBeforeFee: number;
  /** Price the trade actually executes at (impact + fee). */
  effectivePrice: number;
  /** Price impact as a percent of mid. Excludes the fee. */
  slippagePct: number;
  /** Price impact in USD. Excludes the fee. */
  slippageUsd: number;
  feeRate: number;
  feeUsd: number;
  /** units × priceBeforeFee: value after impact, before fee. */
  grossUsd: number;
  /** units × effectivePrice: cost paid (buy) or proceeds received (sell). */
  totalUsd: number;
  /** Pool liquidity used as L, in USD. */
  liquidityUsd: number;
  /** R = liquidityUsd / 2. */
  reserveUsd: number;
  /** Largest trade allowed against this pool, in USD. */
  positionCapUsd: number;
  /** sizeUsd as a percent of pool liquidity. */
  liquiditySharePct: number;
  source: string;
  timestamp: string;
}

export type FillRejectionCode =
  | "INVALID_SIDE"
  | "INVALID_SIZE"
  | "INVALID_MID_PRICE"
  | "INVALID_LIQUIDITY"
  | "INVALID_FEE"
  | "INSUFFICIENT_LIQUIDITY"
  | "POSITION_CAP";

export interface FillRejection {
  code: FillRejectionCode;
  /** Player-facing explanation; safe to show in the UI. */
  message: string;
  requestedUsd?: number;
  limitUsd?: number;
}

export type FillResult =
  | { ok: true; receipt: FillReceipt }
  | { ok: false; rejection: FillRejection };

const isPositiveFinite = (value: number): boolean => Number.isFinite(value) && value > 0;

const isFiniteNumber = (value: number): boolean => typeof value === "number" && Number.isFinite(value);

/** Largest single trade allowed against a pool: 5% of liquidity by default. */
export function maxTradeSizeUsd(
  liquidityUsd: number,
  maxFraction: number = MAX_POSITION_FRACTION_OF_LIQUIDITY,
): number {
  return liquidityUsd * maxFraction;
}

function toIsoTimestamp(input: string | number | Date | undefined): string {
  if (input === undefined) return new Date().toISOString();
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`Invalid fill timestamp: ${String(input)}`);
  }
  return date.toISOString();
}

/**
 * Prices one paper fill against a pool.
 *
 * Returns `{ ok: false, rejection }` for anything a player could trigger
 * (cap, zero liquidity, bad size) instead of throwing, so the UI can show the
 * reason. Programming errors — an invalid timestamp — still throw.
 */
export function priceFill(request: FillRequest): FillResult {
  const {
    side,
    sizeUsd,
    midPrice,
    liquidityUsd,
    feeRate = DEFAULT_FEE_RATE,
    source = DEFAULT_PRICE_SOURCE,
  } = request;

  if (side !== "buy" && side !== "sell") {
    return {
      ok: false,
      rejection: { code: "INVALID_SIDE", message: `Unknown side "${String(side)}".` },
    };
  }

  if (!isPositiveFinite(sizeUsd)) {
    return {
      ok: false,
      rejection: { code: "INVALID_SIZE", message: "Trade size must be greater than zero." },
    };
  }

  if (!isPositiveFinite(midPrice)) {
    return {
      ok: false,
      rejection: {
        code: "INVALID_MID_PRICE",
        message: "Mid price is missing or zero; refusing to price a fill without one.",
      },
    };
  }

  if (!isFiniteNumber(feeRate) || feeRate < 0 || feeRate >= 1) {
    return {
      ok: false,
      rejection: { code: "INVALID_FEE", message: "Fee rate must be between 0 and 1 (exclusive)." },
    };
  }

  const timestamp = toIsoTimestamp(request.timestamp);

  if (!isPositiveFinite(liquidityUsd)) {
    return {
      ok: false,
      rejection: {
        code: "INSUFFICIENT_LIQUIDITY",
        message: "This pool has no usable liquidity, so no fill can be priced.",
        limitUsd: 0,
        requestedUsd: sizeUsd,
      },
    };
  }

  const reserveUsd = liquidityUsd / 2;
  const positionCapUsd = maxTradeSizeUsd(liquidityUsd);

  if (sizeUsd > positionCapUsd) {
    return {
      ok: false,
      rejection: {
        code: "POSITION_CAP",
        message: `Trade of ${formatUsd(sizeUsd)} exceeds the ${formatUsd(positionCapUsd)} cap (${MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}% of pool liquidity).`,
        limitUsd: positionCapUsd,
        requestedUsd: sizeUsd,
      },
    };
  }

  const units = sizeUsd / midPrice;
  if (!isFiniteNumber(units) || units <= 0) {
    return {
      ok: false,
      rejection: { code: "INVALID_SIZE", message: "Trade size and price produce an unusable token amount." },
    };
  }

  const slippagePct = side === "buy" ? sizeUsd / reserveUsd : sizeUsd / (reserveUsd + sizeUsd);
  const priceBeforeFee = side === "buy" ? midPrice * (1 + slippagePct) : midPrice * (1 - slippagePct);
  const effectivePrice = side === "buy" ? priceBeforeFee * (1 + feeRate) : priceBeforeFee * (1 - feeRate);

  const grossUsd = units * priceBeforeFee;
  const totalUsd = units * effectivePrice;
  const slippageUsd = Math.abs(grossUsd - sizeUsd);
  const feeUsd = Math.abs(grossUsd - totalUsd);

  if (![priceBeforeFee, effectivePrice, grossUsd, totalUsd, slippageUsd, feeUsd].every(isFiniteNumber)) {
    return {
      ok: false,
      rejection: { code: "INVALID_SIZE", message: "Trade size is too large to price at this pool size." },
    };
  }

  return {
    ok: true,
    receipt: {
      side,
      sizeUsd,
      units,
      midPrice,
      priceBeforeFee,
      effectivePrice,
      slippagePct: slippagePct * 100,
      slippageUsd,
      feeRate,
      feeUsd,
      grossUsd,
      totalUsd,
      liquidityUsd,
      reserveUsd,
      positionCapUsd,
      liquiditySharePct: (sizeUsd / liquidityUsd) * 100,
      source,
      timestamp,
    },
  };
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}
