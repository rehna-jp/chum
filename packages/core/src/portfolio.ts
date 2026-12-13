import { DEFAULT_FEE_RATE } from "./config.js";
import {
  priceFill,
  type FillReceipt,
  type FillRejection,
  type FillRejectionCode,
  type TradeSide,
} from "./fills.js";

/**
 * Portfolio state and exit-value marking — spec 6.3.
 *
 * The teaching mechanic of the game is that a position is not worth its mid
 * price. A portfolio is marked to what the player would actually net by
 * selling everything now: full position size, constant-product price impact,
 * swap fee, against the pool's current liquidity. Thin pools therefore hurt
 * twice, on the way in and on the way out.
 *
 * Everything here is pure. `applyFill` and `markPortfolio` return new objects
 * and never mutate their inputs, so the server can keep a history of portfolio
 * snapshots and the tests need no clock, network or storage.
 *
 * Cash and units are compared with a 1e-9 tolerance. A player may spend their
 * entire balance or close a position completely; floating-point dust must not
 * block that, and a balance that lands within tolerance of zero is clamped to
 * zero rather than left at -4e-13.
 */

/** Tolerance used when comparing USD and unit amounts. Adds no economic slack. */
const EPSILON = 1e-9;

/** A tradable pool snapshot used to price fills and exit marks for one token. */
export interface TokenMark {
  mint: string;
  /** Mid price in USD per token, from Coingecko. */
  midPrice: number;
  /** Pool reserve in USD (`reserve_in_usd`), used as L. */
  liquidityUsd: number;
  /** Where the price came from. Defaults to the fill engine's source when priced. */
  source?: string;
  /** ISO timestamp of the quote. */
  timestamp?: string;
}

export interface Position {
  mint: string;
  /** Tokens held. */
  units: number;
  /** Cash paid for those units, including the fees paid to acquire them. */
  costBasisUsd: number;
}

/** One priced fill, with the portfolio accounting attached. */
export interface PortfolioFill extends FillReceipt {
  mint: string;
  /** Cost basis released by a sell, or added by a buy. */
  costBasisUsd: number;
  /** Proceeds minus released cost basis. Zero on a buy: nothing is realised yet. */
  realizedPnlUsd: number;
  /** Cash after the fill. Never negative. */
  cashAfterUsd: number;
}

export interface Portfolio {
  playerId: string;
  /** Join order, used as a deterministic tie-break at a cut. */
  joinIndex: number;
  startingBankrollUsd: number;
  cashUsd: number;
  /** Open positions keyed by mint. A closed position is removed, not zeroed. */
  positions: Record<string, Position>;
  fills: PortfolioFill[];
}

export interface CreatePortfolioInput {
  playerId: string;
  joinIndex: number;
  startingBankrollUsd: number;
}

export type PortfolioRejectionCode =
  | FillRejectionCode
  | "MISSING_MARK"
  | "INSUFFICIENT_CASH"
  | "INSUFFICIENT_POSITION";

/** Every rejection is player-facing: the UI shows the reason instead of failing silently. */
export interface PortfolioRejection {
  code: PortfolioRejectionCode;
  message: string;
  requestedUsd?: number;
  limitUsd?: number;
}

export interface ApplyFillInput {
  mint: string;
  side: TradeSide;
  /** Notional at the mid price, in USD. */
  sizeUsd: number;
  /** Current pool snapshot for this mint. */
  mark: TokenMark;
  feeRate?: number;
  timestamp?: string | number | Date;
}

export type ApplyFillResult =
  | { ok: true; portfolio: Portfolio; fill: PortfolioFill }
  | { ok: false; rejection: PortfolioRejection };

/** An open position marked to what selling it now would net. */
export interface PositionMark {
  mint: string;
  units: number;
  costBasisUsd: number;
  midPrice: number | null;
  liquidityUsd: number | null;
  /** units × mid price. The number a naive UI would show. */
  midValueUsd: number;
  /** Cash the player would actually receive selling the whole position now. */
  exitValueUsd: number;
  /** Effective sell price per unit after impact and fee. */
  exitPrice: number | null;
  /** Mid value minus value after impact, before the fee. */
  exitSlippageUsd: number;
  /** Slippage as a percent of mid value. */
  exitSlippagePct: number;
  exitFeeUsd: number;
  /** Exit value minus cost basis. */
  unrealizedPnlUsd: number;
  /** Unrealised PnL as a percent of cost basis. */
  unrealizedPnlPct: number;
  /** Position notional as a percent of the pool's liquidity. */
  exitShareOfLiquidityPct: number;
  /** False when the position cannot be priced; it is then marked to zero. */
  priceable: boolean;
  /** Why the position could not be priced, when `priceable` is false. */
  note?: string;
  /** Quote provenance, so every mark can be traced to a source and a time. */
  source: string | null;
  markTimestamp: string | null;
}

export interface PortfolioMark {
  playerId: string;
  joinIndex: number;
  cashUsd: number;
  /** Sum of units × mid. Display only; not a value the player can realise. */
  positionsMidValueUsd: number;
  /** Sum of exit values: what selling every position now would net. */
  positionsExitValueUsd: number;
  /** Cash plus exit value. This is the number a player is ranked on. */
  equityUsd: number;
  startingBankrollUsd: number;
  pnlUsd: number;
  /** PnL as a percent of the starting bankroll. */
  pnlPct: number;
  /** Slippage the player would pay to liquidate everything now. */
  liquidationSlippageUsd: number;
  /** Fees the player would pay to liquidate everything now. */
  liquidationFeeUsd: number;
  /** Slippage plus fees: the total cost of getting out. */
  liquidationCostUsd: number;
  /** Mints that could not be priced and were marked to zero. */
  unpricedMints: string[];
  positions: PositionMark[];
}

export interface MarkOptions {
  feeRate?: number;
}

export interface ExitQuote {
  midPrice: number;
  liquidityUsd: number;
  /** units × mid price. */
  midValueUsd: number;
  /** Price after price impact, before the fee. */
  priceBeforeFee: number;
  /** Price actually received per unit. */
  effectivePrice: number;
  /** units × effectivePrice: cash received. */
  exitValueUsd: number;
  /** Mid value minus value after impact, before the fee. */
  slippageUsd: number;
  /** Slippage as a percent of mid value; the same figure as a sell fill's `slippagePct`. */
  slippagePct: number;
  feeUsd: number;
  /** R = liquidityUsd / 2. */
  reserveUsd: number;
  /** Mid value as a percent of pool liquidity. */
  liquiditySharePct: number;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isPositiveFinite = (value: unknown): value is number => isFiniteNumber(value) && value > 0;

/** True when a mark carries both a usable price and usable liquidity. */
export function isMarkPriceable(mark: TokenMark | undefined | null): mark is TokenMark {
  return Boolean(
    mark && isPositiveFinite(mark.midPrice) && isPositiveFinite(mark.liquidityUsd),
  );
}

/** Turn a list of marks into the lookup used by `applyFill` and `markPortfolio`. */
export function indexMarks(marks: readonly TokenMark[]): Record<string, TokenMark> {
  const index: Record<string, TokenMark> = {};
  for (const mark of marks) index[mark.mint] = mark;
  return index;
}

function toMarkBook(marks: readonly TokenMark[] | Record<string, TokenMark>): Record<string, TokenMark> {
  if (Array.isArray(marks)) return indexMarks(marks as readonly TokenMark[]);
  return marks as Record<string, TokenMark>;
}

function assertFeeRate(feeRate: number): void {
  if (!isFiniteNumber(feeRate) || feeRate < 0 || feeRate >= 1) {
    throw new RangeError(`Fee rate must be within [0, 1): ${feeRate}`);
  }
}

export function createPortfolio(input: CreatePortfolioInput): Portfolio {
  const { playerId, joinIndex, startingBankrollUsd } = input;

  if (typeof playerId !== "string" || playerId.length === 0) {
    throw new TypeError("playerId must be a non-empty string");
  }
  if (!Number.isInteger(joinIndex) || joinIndex < 0) {
    throw new RangeError(`joinIndex must be a non-negative integer: ${joinIndex}`);
  }
  if (!isPositiveFinite(startingBankrollUsd)) {
    throw new RangeError(`startingBankrollUsd must be greater than zero: ${startingBankrollUsd}`);
  }

  return {
    playerId,
    joinIndex,
    startingBankrollUsd,
    cashUsd: startingBankrollUsd,
    positions: {},
    fills: [],
  };
}

/**
 * Prices one sell of `units` and returns what the player would net. This is the
 * exit mark, and it uses the same constant-product sell formula as the fill
 * engine (spec 6.2) with no position cap: a player who is already holding more
 * than the cap still has to be marked, and marking the whole position in one
 * go is the conservative reading.
 *
 * Returns null when the position or the pool cannot be priced. Callers decide
 * what an unpriceable position is worth; `markPortfolio` marks it to zero and
 * says why instead of inventing a number.
 */
export function quoteExit(
  units: number,
  mark: TokenMark | undefined | null,
  feeRate: number = DEFAULT_FEE_RATE,
): ExitQuote | null {
  assertFeeRate(feeRate);
  if (!isPositiveFinite(units) || !isMarkPriceable(mark)) return null;

  const { midPrice, liquidityUsd } = mark;
  const midValueUsd = units * midPrice;
  if (!isFiniteNumber(midValueUsd) || midValueUsd <= 0) return null;

  const reserveUsd = liquidityUsd / 2;
  const slippageFraction = midValueUsd / (reserveUsd + midValueUsd);
  const priceBeforeFee = midPrice * (1 - slippageFraction);
  const effectivePrice = priceBeforeFee * (1 - feeRate);
  const exitValueUsd = units * effectivePrice;

  if (![priceBeforeFee, effectivePrice, exitValueUsd].every(isFiniteNumber)) return null;

  return {
    midPrice,
    liquidityUsd,
    midValueUsd,
    priceBeforeFee,
    effectivePrice,
    exitValueUsd,
    slippageUsd: units * (midPrice - priceBeforeFee),
    slippagePct: slippageFraction * 100,
    feeUsd: units * (priceBeforeFee - effectivePrice),
    reserveUsd,
    liquiditySharePct: (midValueUsd / liquidityUsd) * 100,
  };
}

/**
 * Applies one buy or sell to a portfolio.
 *
 * Rejections are returned, never thrown: a player can ask for more than their
 * cash or more than they hold, and the UI has to explain it. The returned
 * portfolio is a new object; the argument is left untouched.
 */
export function applyFill(portfolio: Portfolio, input: ApplyFillInput): ApplyFillResult {
  const { mint, side, sizeUsd, mark, feeRate = DEFAULT_FEE_RATE, timestamp } = input;

  if (!mark || mark.mint !== mint) {
    return {
      ok: false,
      rejection: {
        code: "MISSING_MARK",
        message: "No current pool price for this token, so the order cannot be priced.",
        requestedUsd: sizeUsd,
      },
    };
  }

  const result = priceFill({
    side,
    sizeUsd,
    midPrice: mark.midPrice,
    liquidityUsd: mark.liquidityUsd,
    feeRate,
    source: mark.source,
    timestamp,
  });

  if (!result.ok) {
    return { ok: false, rejection: rejectFill(result.rejection) };
  }

  const receipt = result.receipt;
  const position = portfolio.positions[mint];

  if (side === "buy") {
    if (receipt.totalUsd > portfolio.cashUsd + EPSILON) {
      return {
        ok: false,
        rejection: {
          code: "INSUFFICIENT_CASH",
          message: `This buy costs ${money(receipt.totalUsd)} including slippage and fees; only ${money(portfolio.cashUsd)} is available.`,
          requestedUsd: receipt.totalUsd,
          limitUsd: portfolio.cashUsd,
        },
      };
    }

    const cashUsd = clampZero(portfolio.cashUsd - receipt.totalUsd);
    const next: Portfolio = {
      ...portfolio,
      cashUsd,
      positions: {
        ...portfolio.positions,
        [mint]: {
          mint,
          units: (position?.units ?? 0) + receipt.units,
          costBasisUsd: (position?.costBasisUsd ?? 0) + receipt.totalUsd,
        },
      },
      fills: [...portfolio.fills, fillRecord(receipt, mint, receipt.totalUsd, 0, cashUsd)],
    };

    return { ok: true, portfolio: next, fill: next.fills[next.fills.length - 1] as PortfolioFill };
  }

  if (!position || position.units <= EPSILON) {
    return {
      ok: false,
      rejection: {
        code: "INSUFFICIENT_POSITION",
        message: "There is no open position in this token to sell.",
        requestedUsd: sizeUsd,
        limitUsd: 0,
      },
    };
  }

  if (receipt.units > position.units + EPSILON) {
    return {
      ok: false,
      rejection: {
        code: "INSUFFICIENT_POSITION",
        message: `This sell needs ${formatUnits(receipt.units)} tokens; the position holds ${formatUnits(position.units)}.`,
        requestedUsd: sizeUsd,
        limitUsd: position.units * mark.midPrice,
      },
    };
  }

  const closing = position.units - receipt.units <= EPSILON;
  const releasedBasis = closing
    ? position.costBasisUsd
    : position.costBasisUsd * (receipt.units / position.units);
  const cashUsd = clampZero(portfolio.cashUsd + receipt.totalUsd);
  const realizedPnlUsd = receipt.totalUsd - releasedBasis;

  const next: Portfolio = {
    ...portfolio,
    cashUsd,
    positions: { ...portfolio.positions },
    fills: [...portfolio.fills, fillRecord(receipt, mint, releasedBasis, realizedPnlUsd, cashUsd)],
  };

  if (closing) {
    delete next.positions[mint];
  } else {
    next.positions[mint] = {
      mint,
      units: position.units - receipt.units,
      costBasisUsd: position.costBasisUsd - releasedBasis,
    };
  }

  return {
    ok: true,
    portfolio: next,
    fill: next.fills[next.fills.length - 1] as PortfolioFill,
  };
}

/**
 * Marks every open position to its exit value and totals the portfolio.
 *
 * A position whose mark is missing, or whose pool has no usable liquidity, is
 * worth zero here and is listed in `unpricedMints`. That is deliberately harsh:
 * if the data cannot price an exit, the game must not pretend the tokens are
 * worth their last mid price. Callers surface the flag.
 */
export function markPortfolio(
  portfolio: Portfolio,
  marks: readonly TokenMark[] | Record<string, TokenMark>,
  options: MarkOptions = {},
): PortfolioMark {
  const feeRate = options.feeRate ?? DEFAULT_FEE_RATE;
  assertFeeRate(feeRate);

  const book = toMarkBook(marks);
  const positions: PositionMark[] = [];
  const unpricedMints: string[] = [];

  for (const position of Object.values(portfolio.positions)) {
    const mark = book[position.mint];
    const quote = quoteExit(position.units, mark, feeRate);
    const markPrice = mark && isPositiveFinite(mark.midPrice) ? mark.midPrice : null;
    const markLiquidityUsd = mark && isPositiveFinite(mark.liquidityUsd) ? mark.liquidityUsd : null;
    const midValueUsd = markPrice !== null ? position.units * markPrice : 0;
    const exitValueUsd = quote?.exitValueUsd ?? 0;

    if (!quote) unpricedMints.push(position.mint);

    positions.push({
      mint: position.mint,
      units: position.units,
      costBasisUsd: position.costBasisUsd,
      midPrice: markPrice,
      liquidityUsd: markLiquidityUsd,
      midValueUsd: isFiniteNumber(midValueUsd) ? midValueUsd : 0,
      exitValueUsd,
      exitPrice: quote?.effectivePrice ?? null,
      exitSlippageUsd: quote?.slippageUsd ?? 0,
      exitSlippagePct: quote?.slippagePct ?? 0,
      exitFeeUsd: quote?.feeUsd ?? 0,
      unrealizedPnlUsd: exitValueUsd - position.costBasisUsd,
      unrealizedPnlPct:
        position.costBasisUsd > 0
          ? ((exitValueUsd - position.costBasisUsd) / position.costBasisUsd) * 100
          : 0,
      exitShareOfLiquidityPct: quote?.liquiditySharePct ?? 0,
      priceable: quote !== null,
      ...(quote ? {} : { note: unpriceableNote(mark) }),
      source: mark?.source ?? null,
      markTimestamp: mark?.timestamp ?? null,
    });
  }

  // Object key order follows insertion, which follows the first buy. Sorting by
  // mint keeps the mark stable across runs and across snapshots.
  positions.sort((a, b) => (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));

  const positionsMidValueUsd = sum(positions.map((p) => p.midValueUsd));
  const positionsExitValueUsd = sum(positions.map((p) => p.exitValueUsd));
  const liquidationSlippageUsd = sum(positions.map((p) => p.exitSlippageUsd));
  const liquidationFeeUsd = sum(positions.map((p) => p.exitFeeUsd));
  const equityUsd = portfolio.cashUsd + positionsExitValueUsd;
  const pnlUsd = equityUsd - portfolio.startingBankrollUsd;

  return {
    playerId: portfolio.playerId,
    joinIndex: portfolio.joinIndex,
    cashUsd: portfolio.cashUsd,
    positionsMidValueUsd,
    positionsExitValueUsd,
    equityUsd,
    startingBankrollUsd: portfolio.startingBankrollUsd,
    pnlUsd,
    pnlPct: (pnlUsd / portfolio.startingBankrollUsd) * 100,
    liquidationSlippageUsd,
    liquidationFeeUsd,
    liquidationCostUsd: liquidationSlippageUsd + liquidationFeeUsd,
    unpricedMints,
    positions,
  };
}

function unpriceableNote(mark: TokenMark | undefined): string {
  if (!mark) return "No price mark for this token; marked to zero rather than guessed.";
  if (!isPositiveFinite(mark.midPrice)) return "Mark has no usable price; marked to zero rather than guessed.";
  return "Pool has no usable liquidity; the position cannot be sold and is marked to zero.";
}

function rejectFill(rejection: FillRejection): PortfolioRejection {
  return {
    code: rejection.code,
    message: rejection.message,
    ...(rejection.requestedUsd === undefined ? {} : { requestedUsd: rejection.requestedUsd }),
    ...(rejection.limitUsd === undefined ? {} : { limitUsd: rejection.limitUsd }),
  };
}

function fillRecord(
  receipt: FillReceipt,
  mint: string,
  costBasisUsd: number,
  realizedPnlUsd: number,
  cashAfterUsd: number,
): PortfolioFill {
  return { ...receipt, mint, costBasisUsd, realizedPnlUsd, cashAfterUsd };
}

function clampZero(value: number): number {
  return Math.abs(value) <= EPSILON ? 0 : value;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function money(value: number): string {
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function formatUnits(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}
