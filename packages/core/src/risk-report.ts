import {
  DEFAULT_FEE_RATE,
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
} from "./config.js";
import {
  quoteExit,
  type Portfolio,
  type PortfolioMark,
  type TokenMark,
} from "./portfolio.js";

/**
 * Post-game risk report — spec 6.6.
 *
 * Pure computation over a player's portfolio fill history, observed round
 * marks, and final/frozen exit mark. Every metric carries its explicit model
 * assumption so the UI can show assumptions beside every number.
 */

const EPSILON = 1e-9;

export interface SlippageCostBreakdown {
  /** Slippage paid on executed buy and sell fills (USD). Excludes swap fees. */
  executedSlippageUsd: number;
  /** Executed slippage as a percent of starting bankroll. */
  executedSlippagePctOfBankroll: number;
  /** Assumed exit slippage on open positions at the final/frozen mark (USD). */
  liquidationSlippageUsd: number;
  /** Liquidation slippage as a percent of starting bankroll. */
  liquidationSlippagePctOfBankroll: number;
  /** Total slippage cost = executed + liquidation slippage (USD). */
  totalSlippageUsd: number;
  /** Total slippage cost as a percent of starting bankroll. */
  totalSlippagePctOfBankroll: number;
  /** Swap fees paid on executed fills (USD), kept separate from slippage. */
  executedFeeUsd: number;
  /** Assumed swap fees to exit open positions at the final/frozen mark (USD). */
  liquidationFeeUsd: number;
  /** Total swap fees = executed + liquidation fees (USD). */
  totalFeeUsd: number;
  /** Total execution drag = totalSlippageUsd + totalFeeUsd (USD). */
  totalExecutionCostUsd: number;
  /** Total execution drag as a percent of starting bankroll. */
  totalExecutionCostPctOfBankroll: number;
  /** Number of executed fills included in the calculation. */
  fillCount: number;
  /** Explicit model assumption displayed beside the number. */
  assumption: string;
}

export interface LargestConcentration {
  /** Mint with the highest share of portfolio equity, or null if never exposed. */
  mint: string | null;
  /** Display symbol when provided. */
  symbol: string | null;
  /** Peak share of exit-valued portfolio equity held in one token (%). */
  peakConcentrationPct: number;
  /** Share of exit-valued portfolio equity in that token at game end/cut (%). */
  finalConcentrationPct: number;
  /** Pool reserve USD for that token at the peak snapshot. */
  liquidityUsd: number | null;
  /** Exit value of that position at the peak snapshot (USD). */
  positionExitValueUsd: number;
  /** Portfolio exit equity at the peak snapshot (USD). */
  portfolioEquityUsd: number;
  /** Timestamp of the peak snapshot, when known. */
  observedAt: string | null;
  /** Whether peak concentration remained open at the end, occurred mid-game, or none. */
  basis: "open_at_end" | "peak_during_game" | "none";
  /** Explicit model assumption displayed beside the number. */
  assumption: string;
}

export interface LiquidityExposureEntry {
  mint: string;
  symbol: string | null;
  /** Peak position mid notional divided by pool liquidity (%). */
  peakPoolSharePct: number;
  /** Peak position mid notional (USD). */
  peakMidValueUsd: number;
  /** Units still held at the final/frozen mark (0 if closed). */
  finalUnits: number;
  /** Final open position mid notional divided by pool liquidity (0 if closed). */
  finalPoolSharePct: number;
  /** Final exit slippage (%) if liquidated in one trade (0 if closed). */
  finalExitSlippagePct: number;
  /** Final exit slippage (USD) if liquidated in one trade (0 if closed). */
  finalExitSlippageUsd: number;
  /** Pool liquidity USD used as denominator. */
  liquidityUsd: number | null;
  /** Whether the position remained open, was closed, or was unpriceable at finish. */
  status: "open" | "closed" | "unpriceable";
  /** Explicit per-position assumption displayed beside the number. */
  assumption: string;
}

export type DecisionKind = "realized_sell" | "marked_position";

export interface DecisionSummary {
  kind: DecisionKind;
  mint: string;
  symbol: string | null;
  /** Realized PnL for a sell fill, or exit-marked unrealized PnL for an open position (USD). */
  pnlUsd: number;
  /** Return as a percent of released or remaining cost basis. */
  pnlPct: number;
  /** Released cost basis (sell) or open cost basis (open position), in USD. */
  costBasisUsd: number;
  /** Net cash proceeds (sell) or exit-marked value (open position), in USD. */
  valueUsd: number;
  /** Units sold or currently held. */
  units: number;
  /** Historical fill timestamp or final mark timestamp. */
  timestamp: string | null;
  /** Concise label describing the trade or open holding. */
  summary: string;
}

export interface DecisionBreakdown {
  best: DecisionSummary | null;
  worst: DecisionSummary | null;
  /** Sum of realized PnL across all sell fills (USD). */
  totalRealizedPnlUsd: number;
  /** Sum of exit-marked unrealized PnL across all open positions (USD). */
  totalMarkedPnlUsd: number;
  /** Count of sell fills + open positions evaluated. */
  evaluatedCount: number;
  /** Explicit model assumption displayed beside the number. */
  assumption: string;
}

export interface RiskReportOutcome {
  status: "winner" | "survivor" | "eliminated" | "forfeited" | "finished";
  rank?: number;
  sharedRank?: number;
  roundsPlayed?: number;
  eliminatedRound?: number | null;
}

export interface RiskReportInput {
  portfolio: Portfolio;
  finalMark: PortfolioMark;
  /** Chronological round/trade portfolio marks observed while active. */
  markHistory?: readonly PortfolioMark[];
  /** Optional mint -> display symbol lookup. */
  symbolsByMint?: Readonly<Record<string, string>>;
  /** Optional fee rate override when reconstructing post-fill exit values. */
  feeRate?: number;
  /** Optional room finish/elimination context for the plain-language takeaway. */
  outcome?: RiskReportOutcome;
}

export interface RiskReport {
  playerId: string;
  startingBankrollUsd: number;
  finalEquityUsd: number;
  finalCashUsd: number;
  finalPnlUsd: number;
  finalPnlPct: number;
  fillCount: number;
  slippage: SlippageCostBreakdown;
  largestConcentration: LargestConcentration;
  liquidityExposure: LiquidityExposureEntry[];
  maxPoolSharePct: number;
  liquidityExposureAssumption: string;
  decisions: DecisionBreakdown;
  takeaway: string;
  unpricedMints: string[];
}

interface ConcentrationSample {
  mint: string;
  concentrationPct: number;
  liquidityUsd: number | null;
  positionExitValueUsd: number;
  portfolioEquityUsd: number;
  observedAt: string | null;
}

interface PoolShareAccumulator {
  mint: string;
  peakPoolSharePct: number;
  peakMidValueUsd: number;
  liquidityUsd: number | null;
}

export function buildRiskReport(input: RiskReportInput): RiskReport {
  const { portfolio, finalMark, markHistory = [], symbolsByMint = {}, outcome } = input;

  if (portfolio.playerId !== finalMark.playerId) {
    throw new TypeError(
      `Portfolio playerId (${portfolio.playerId}) does not match finalMark playerId (${finalMark.playerId})`,
    );
  }
  if (!Number.isFinite(portfolio.startingBankrollUsd) || portfolio.startingBankrollUsd <= 0) {
    throw new RangeError(
      `startingBankrollUsd must be greater than zero: ${portfolio.startingBankrollUsd}`,
    );
  }

  const feeRate = input.feeRate ?? portfolio.fills[0]?.feeRate ?? DEFAULT_FEE_RATE;
  const startingBankrollUsd = portfolio.startingBankrollUsd;
  const symbolFor = (mint: string): string | null => symbolsByMint[mint] ?? null;

  /* ---------------------------------------------------------------- */
  /* 1. Total slippage cost (USD and % of bankroll)                   */
  /* ---------------------------------------------------------------- */

  const executedSlippageUsd = sum(portfolio.fills.map((fill) => fill.slippageUsd));
  const executedFeeUsd = sum(portfolio.fills.map((fill) => fill.feeUsd));
  const liquidationSlippageUsd = finalMark.liquidationSlippageUsd;
  const liquidationFeeUsd = finalMark.liquidationFeeUsd;

  const totalSlippageUsd = executedSlippageUsd + liquidationSlippageUsd;
  const totalFeeUsd = executedFeeUsd + liquidationFeeUsd;
  const totalExecutionCostUsd = totalSlippageUsd + totalFeeUsd;

  const capPct = Math.round(MAX_POSITION_FRACTION_OF_LIQUIDITY * 100);
  const feePctLabel = `${(feeRate * 100).toFixed(2)}%`;

  const slippage: SlippageCostBreakdown = {
    executedSlippageUsd,
    executedSlippagePctOfBankroll: (executedSlippageUsd / startingBankrollUsd) * 100,
    liquidationSlippageUsd,
    liquidationSlippagePctOfBankroll: (liquidationSlippageUsd / startingBankrollUsd) * 100,
    totalSlippageUsd,
    totalSlippagePctOfBankroll: (totalSlippageUsd / startingBankrollUsd) * 100,
    executedFeeUsd,
    liquidationFeeUsd,
    totalFeeUsd,
    totalExecutionCostUsd,
    totalExecutionCostPctOfBankroll: (totalExecutionCostUsd / startingBankrollUsd) * 100,
    fillCount: portfolio.fills.length,
    assumption:
      portfolio.fills.length === 0
        ? `Constant-product AMM model (R = L / 2) with ${capPct}% single-trade cap and ${feePctLabel} swap fee; no trades were placed.`
        : `Constant-product AMM model (R = L / 2) with ${capPct}% single-trade cap; sums executed fill impact across ${portfolio.fills.length} fill(s) plus assumed 1-shot exit impact on open holdings. ${feePctLabel} swap fees are itemized separately.`,
  };

  /* ---------------------------------------------------------------- */
  /* 2 & 3. Concentration and liquidity-adjusted exposure             */
  /* ---------------------------------------------------------------- */

  const concentrationSamples: ConcentrationSample[] = [];
  const poolSharesByMint = new Map<string, PoolShareAccumulator>();
  const knownLiquidityByMint = new Map<string, number>();

  const recordPoolShare = (
    mint: string,
    poolSharePct: number,
    midValueUsd: number,
    liquidityUsd: number | null,
  ): void => {
    if (liquidityUsd !== null && Number.isFinite(liquidityUsd) && liquidityUsd > 0) {
      knownLiquidityByMint.set(mint, liquidityUsd);
    }
    const existing = poolSharesByMint.get(mint);
    if (!existing) {
      poolSharesByMint.set(mint, {
        mint,
        peakPoolSharePct: poolSharePct,
        peakMidValueUsd: midValueUsd,
        liquidityUsd,
      });
      return;
    }
    if (
      poolSharePct > existing.peakPoolSharePct ||
      (poolSharePct === existing.peakPoolSharePct && midValueUsd > existing.peakMidValueUsd)
    ) {
      existing.peakPoolSharePct = poolSharePct;
      existing.peakMidValueUsd = midValueUsd;
      existing.liquidityUsd = liquidityUsd ?? existing.liquidityUsd;
    } else if (existing.liquidityUsd === null && liquidityUsd !== null) {
      existing.liquidityUsd = liquidityUsd;
    }
  };

  // Replay fills step-by-step so closed positions still report peak concentration
  // and peak pool share even when no markHistory was passed.
  const simPositions = new Map<string, { units: number }>();
  const simMarks = new Map<string, TokenMark>();

  for (const fill of portfolio.fills) {
    simMarks.set(fill.mint, {
      mint: fill.mint,
      midPrice: fill.midPrice,
      liquidityUsd: fill.liquidityUsd,
      source: fill.source,
      timestamp: fill.timestamp,
    });
    knownLiquidityByMint.set(fill.mint, fill.liquidityUsd);

    const prevUnits = simPositions.get(fill.mint)?.units ?? 0;
    if (fill.side === "buy") {
      simPositions.set(fill.mint, { units: prevUnits + fill.units });
    } else {
      const remaining = prevUnits - fill.units;
      if (remaining <= EPSILON) simPositions.delete(fill.mint);
      else simPositions.set(fill.mint, { units: remaining });
    }

    let positionsExitUsd = 0;
    const quotes: Array<{
      mint: string;
      exitValueUsd: number;
      midValueUsd: number;
      liquiditySharePct: number;
      liquidityUsd: number;
    }> = [];

    for (const [mint, pos] of simPositions.entries()) {
      const mark = simMarks.get(mint);
      const quote = quoteExit(pos.units, mark, fill.feeRate);
      if (quote) {
        positionsExitUsd += quote.exitValueUsd;
        quotes.push({
          mint,
          exitValueUsd: quote.exitValueUsd,
          midValueUsd: quote.midValueUsd,
          liquiditySharePct: quote.liquiditySharePct,
          liquidityUsd: quote.liquidityUsd,
        });
      }
    }

    const equityUsd = fill.cashAfterUsd + positionsExitUsd;
    for (const item of quotes) {
      const concentrationPct = equityUsd > 0 ? (item.exitValueUsd / equityUsd) * 100 : 0;
      concentrationSamples.push({
        mint: item.mint,
        concentrationPct,
        liquidityUsd: item.liquidityUsd,
        positionExitValueUsd: item.exitValueUsd,
        portfolioEquityUsd: equityUsd,
        observedAt: fill.timestamp,
      });
      recordPoolShare(item.mint, item.liquiditySharePct, item.midValueUsd, item.liquidityUsd);
    }

    if (!poolSharesByMint.has(fill.mint)) {
      recordPoolShare(fill.mint, fill.liquiditySharePct, fill.sizeUsd, fill.liquidityUsd);
    }
  }

  for (const mark of [...markHistory, finalMark]) {
    for (const pos of mark.positions) {
      const liquidity = pos.liquidityUsd ?? knownLiquidityByMint.get(pos.mint) ?? null;
      const concentrationPct =
        pos.priceable && mark.equityUsd > 0 ? (pos.exitValueUsd / mark.equityUsd) * 100 : 0;
      concentrationSamples.push({
        mint: pos.mint,
        concentrationPct,
        liquidityUsd: liquidity,
        positionExitValueUsd: pos.exitValueUsd,
        portfolioEquityUsd: mark.equityUsd,
        observedAt: pos.markTimestamp,
      });
      recordPoolShare(
        pos.mint,
        pos.priceable ? pos.exitShareOfLiquidityPct : 0,
        pos.midValueUsd,
        liquidity,
      );
    }
  }

  const finalPositionByMint = new Map(finalMark.positions.map((pos) => [pos.mint, pos]));

  const largestConcentration = buildLargestConcentration(
    concentrationSamples,
    finalPositionByMint,
    finalMark,
    symbolFor,
  );

  const liquidityExposure: LiquidityExposureEntry[] = [...poolSharesByMint.values()]
    .map((acc) => {
      const finalPos = finalPositionByMint.get(acc.mint);
      const status: LiquidityExposureEntry["status"] = !finalPos
        ? "closed"
        : finalPos.priceable
          ? "open"
          : "unpriceable";
      const liquidityUsd =
        finalPos?.liquidityUsd ?? acc.liquidityUsd ?? knownLiquidityByMint.get(acc.mint) ?? null;

      let assumption: string;
      if (status === "closed") {
        assumption =
          "Closed before game end; peak pool share is peak mid notional divided by pool reserve_in_usd.";
      } else if (status === "unpriceable") {
        assumption =
          finalPos?.note ?? "Pool price or liquidity missing at finish; exit value marked to $0.";
      } else {
        assumption =
          "Open at finish; pool share is mid notional divided by pool reserve_in_usd. Exit slippage assumes 1-shot liquidation of remaining units.";
      }

      return {
        mint: acc.mint,
        symbol: symbolFor(acc.mint),
        peakPoolSharePct: acc.peakPoolSharePct,
        peakMidValueUsd: acc.peakMidValueUsd,
        finalUnits: finalPos?.units ?? 0,
        finalPoolSharePct: finalPos && finalPos.priceable ? finalPos.exitShareOfLiquidityPct : 0,
        finalExitSlippagePct: finalPos && finalPos.priceable ? finalPos.exitSlippagePct : 0,
        finalExitSlippageUsd: finalPos ? finalPos.exitSlippageUsd : 0,
        liquidityUsd,
        status,
        assumption,
      };
    })
    .sort((a, b) => {
      if (b.peakPoolSharePct !== a.peakPoolSharePct) {
        return b.peakPoolSharePct - a.peakPoolSharePct;
      }
      if (b.finalPoolSharePct !== a.finalPoolSharePct) {
        return b.finalPoolSharePct - a.finalPoolSharePct;
      }
      return a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
    });

  const maxPoolSharePct = liquidityExposure.reduce(
    (max, entry) => Math.max(max, entry.peakPoolSharePct),
    0,
  );

  const liquidityExposureAssumption =
    liquidityExposure.length === 0
      ? "No positions opened; 0% of pool liquidity used."
      : `Pool share = position mid notional (units × mid) / pool reserve_in_usd. Each single order is capped at ${capPct}%, but stacked buys can exceed ${capPct}% of the pool.`;

  /* ---------------------------------------------------------------- */
  /* 4. Best and worst decision (by realized and marked PnL)          */
  /* ---------------------------------------------------------------- */

  const decisions = buildDecisions(portfolio, finalMark, symbolFor);

  /* ---------------------------------------------------------------- */
  /* 5. One plain-language takeaway                                   */
  /* ---------------------------------------------------------------- */

  const takeaway = buildTakeaway({
    portfolio,
    finalMark,
    slippage,
    largestConcentration,
    maxPoolSharePct,
    symbolFor,
    outcome,
  });

  return {
    playerId: portfolio.playerId,
    startingBankrollUsd,
    finalEquityUsd: finalMark.equityUsd,
    finalCashUsd: finalMark.cashUsd,
    finalPnlUsd: finalMark.pnlUsd,
    finalPnlPct: finalMark.pnlPct,
    fillCount: portfolio.fills.length,
    slippage,
    largestConcentration,
    liquidityExposure,
    maxPoolSharePct,
    liquidityExposureAssumption,
    decisions,
    takeaway,
    unpricedMints: [...finalMark.unpricedMints],
  };
}

function buildLargestConcentration(
  samples: readonly ConcentrationSample[],
  finalPositionByMint: ReadonlyMap<string, PortfolioMark["positions"][number]>,
  finalMark: PortfolioMark,
  symbolFor: (mint: string) => string | null,
): LargestConcentration {
  if (samples.length === 0) {
    return {
      mint: null,
      symbol: null,
      peakConcentrationPct: 0,
      finalConcentrationPct: 0,
      liquidityUsd: null,
      positionExitValueUsd: 0,
      portfolioEquityUsd: finalMark.equityUsd,
      observedAt: null,
      basis: "none",
      assumption: "Held 100% paper cash throughout the game; no token concentration.",
    };
  }

  const finalConcFor = (mint: string): number => {
    const pos = finalPositionByMint.get(mint);
    if (!pos || !pos.priceable || finalMark.equityUsd <= 0) return 0;
    return (pos.exitValueUsd / finalMark.equityUsd) * 100;
  };

  let best = samples[0]!;
  for (let index = 1; index < samples.length; index += 1) {
    const candidate = samples[index]!;
    if (candidate.concentrationPct > best.concentrationPct + EPSILON) {
      best = candidate;
      continue;
    }
    if (Math.abs(candidate.concentrationPct - best.concentrationPct) <= EPSILON) {
      const candidateFinal = finalConcFor(candidate.mint);
      const bestFinal = finalConcFor(best.mint);
      if (candidateFinal > bestFinal + EPSILON) {
        best = candidate;
      } else if (
        Math.abs(candidateFinal - bestFinal) <= EPSILON &&
        candidate.mint < best.mint
      ) {
        best = candidate;
      }
    }
  }

  const finalConcentrationPct = finalConcFor(best.mint);
  const basis: LargestConcentration["basis"] =
    finalConcentrationPct > 0 && Math.abs(best.concentrationPct - finalConcentrationPct) <= 1e-6
      ? "open_at_end"
      : "peak_during_game";

  return {
    mint: best.mint,
    symbol: symbolFor(best.mint),
    peakConcentrationPct: best.concentrationPct,
    finalConcentrationPct,
    liquidityUsd: best.liquidityUsd,
    positionExitValueUsd: best.positionExitValueUsd,
    portfolioEquityUsd: best.portfolioEquityUsd,
    observedAt: best.observedAt,
    basis,
    assumption:
      "Peak position exit value divided by total exit-valued portfolio equity (cash + exit values) across observed round marks and post-fill states; pool liquidity is the scenario reserve snapshot.",
  };
}

function buildDecisions(
  portfolio: Portfolio,
  finalMark: PortfolioMark,
  symbolFor: (mint: string) => string | null,
): DecisionBreakdown {
  const candidates: DecisionSummary[] = [];

  for (const fill of portfolio.fills) {
    if (fill.side !== "sell") continue;
    const symbol = symbolFor(fill.mint);
    const label = symbol ?? shortMint(fill.mint);
    candidates.push({
      kind: "realized_sell",
      mint: fill.mint,
      symbol,
      pnlUsd: fill.realizedPnlUsd,
      pnlPct: fill.costBasisUsd > 0 ? (fill.realizedPnlUsd / fill.costBasisUsd) * 100 : 0,
      costBasisUsd: fill.costBasisUsd,
      valueUsd: fill.totalUsd,
      units: fill.units,
      timestamp: fill.timestamp,
      summary: `Sold ${formatUnitsCompact(fill.units)} ${label} (realized)`,
    });
  }

  for (const pos of finalMark.positions) {
    const symbol = symbolFor(pos.mint);
    const label = symbol ?? shortMint(pos.mint);
    candidates.push({
      kind: "marked_position",
      mint: pos.mint,
      symbol,
      pnlUsd: pos.unrealizedPnlUsd,
      pnlPct: pos.unrealizedPnlPct,
      costBasisUsd: pos.costBasisUsd,
      valueUsd: pos.exitValueUsd,
      units: pos.units,
      timestamp: pos.markTimestamp,
      summary: `Held ${formatUnitsCompact(pos.units)} ${label} (exit-marked)`,
    });
  }

  const totalRealizedPnlUsd = candidates
    .filter((candidate) => candidate.kind === "realized_sell")
    .reduce((total, candidate) => total + candidate.pnlUsd, 0);
  const totalMarkedPnlUsd = candidates
    .filter((candidate) => candidate.kind === "marked_position")
    .reduce((total, candidate) => total + candidate.pnlUsd, 0);

  const sortedDesc = [...candidates].sort((a, b) => {
    if (b.pnlUsd !== a.pnlUsd) return b.pnlUsd - a.pnlUsd;
    if (b.pnlPct !== a.pnlPct) return b.pnlPct - a.pnlPct;
    if (a.kind !== b.kind) return a.kind === "realized_sell" ? -1 : 1;
    if (a.mint !== b.mint) return a.mint < b.mint ? -1 : 1;
    return (a.timestamp ?? "") < (b.timestamp ?? "") ? -1 : 1;
  });

  let best: DecisionSummary | null = null;
  let worst: DecisionSummary | null = null;

  if (sortedDesc.length === 1) {
    const only = sortedDesc[0]!;
    if (only.pnlUsd >= 0) best = only;
    else worst = only;
  } else if (sortedDesc.length >= 2) {
    best = sortedDesc[0]!;
    worst = sortedDesc[sortedDesc.length - 1]!;
  }

  return {
    best,
    worst,
    totalRealizedPnlUsd,
    totalMarkedPnlUsd,
    evaluatedCount: candidates.length,
    assumption:
      "Evaluates every sell fill by realized PnL (average cost basis, net of entry/exit slippage and fees) and every open position by exit-marked unrealized PnL; realized + marked PnL reconciles to total PnL.",
  };
}

function buildTakeaway(params: {
  portfolio: Portfolio;
  finalMark: PortfolioMark;
  slippage: SlippageCostBreakdown;
  largestConcentration: LargestConcentration;
  maxPoolSharePct: number;
  symbolFor: (mint: string) => string | null;
  outcome?: RiskReportOutcome;
}): string {
  const {
    portfolio,
    finalMark,
    slippage,
    largestConcentration,
    maxPoolSharePct,
    symbolFor,
    outcome,
  } = params;

  const fillCount = portfolio.fills.length;
  const labelFor = (mint: string | null): string => {
    if (!mint) return "token";
    return symbolFor(mint) ?? shortMint(mint);
  };

  if (fillCount === 0) {
    if (outcome?.status === "eliminated" && outcome.eliminatedRound) {
      return `No trades placed; stayed 100% in paper cash with $0.00 slippage, finishing at ${usd(finalMark.equityUsd)} and eliminated at round ${outcome.eliminatedRound}.`;
    }
    return `No trades placed; stayed 100% in paper cash with $0.00 slippage and avoided market impact, finishing at ${usd(finalMark.equityUsd)}.`;
  }

  if (finalMark.unpricedMints.length > 0) {
    const names = finalMark.unpricedMints.map((mint) => labelFor(mint)).join(", ");
    return `Held an unpriceable position (${names}) marked to $0 at finish because pool price or liquidity was unavailable.`;
  }

  if (
    maxPoolSharePct >= MAX_POSITION_FRACTION_OF_LIQUIDITY * 100 ||
    slippage.totalSlippagePctOfBankroll >= 2
  ) {
    const tokenSuffix = largestConcentration.mint
      ? ` in ${labelFor(largestConcentration.mint)}`
      : "";
    return `Peak exposure reached ${pct(maxPoolSharePct, 2)} of pool liquidity${tokenSuffix}, driving ${usd(slippage.totalSlippageUsd)} (${pct(slippage.totalSlippagePctOfBankroll, 2)} of bankroll) in slippage across ${fillCount} fill${fillCount === 1 ? "" : "s"} and exit marking.`;
  }

  if (largestConcentration.peakConcentrationPct >= 50 && finalMark.pnlUsd < 0) {
    return `Peak concentration of ${pct(largestConcentration.peakConcentrationPct, 1)} in ${labelFor(largestConcentration.mint)} against ${usdCompact(largestConcentration.liquidityUsd)} pool liquidity amplified a ${usd(Math.abs(finalMark.pnlUsd))} (${pct(Math.abs(finalMark.pnlPct), 1)}) loss.`;
  }

  if (largestConcentration.peakConcentrationPct >= 50 && finalMark.pnlUsd > 0) {
    return `A concentrated ${pct(largestConcentration.peakConcentrationPct, 1)} allocation in ${labelFor(largestConcentration.mint)} netted +${usd(finalMark.pnlUsd)} (+${pct(finalMark.pnlPct, 1)}) after ${usd(slippage.totalSlippageUsd)} (${pct(slippage.totalSlippagePctOfBankroll, 2)} of bankroll) in slippage.`;
  }

  if (slippage.totalExecutionCostUsd > Math.abs(finalMark.pnlUsd) && fillCount >= 4) {
    return `Frequent trading across ${fillCount} fills cost ${usd(slippage.totalSlippageUsd)} in slippage plus ${usd(slippage.totalFeeUsd)} in fees (${pct(slippage.totalExecutionCostPctOfBankroll, 2)} of bankroll), exceeding net PnL.`;
  }

  if (finalMark.pnlUsd > 0) {
    return `Kept peak concentration at ${pct(largestConcentration.peakConcentrationPct, 1)} and max pool share at ${pct(maxPoolSharePct, 2)}, netting +${usd(finalMark.pnlUsd)} (+${pct(finalMark.pnlPct, 1)}) after ${usd(slippage.totalSlippageUsd)} in slippage.`;
  }

  if (finalMark.pnlUsd < 0) {
    return `Finished down ${usd(Math.abs(finalMark.pnlUsd))} (-${pct(Math.abs(finalMark.pnlPct), 1)}) with ${pct(largestConcentration.peakConcentrationPct, 1)} peak concentration and ${usd(slippage.totalSlippageUsd)} (${pct(slippage.totalSlippagePctOfBankroll, 2)} of bankroll) in total slippage.`;
  }

  return `Finished flat at ${usd(finalMark.equityUsd)} with ${usd(slippage.totalSlippageUsd)} (${pct(slippage.totalSlippagePctOfBankroll, 2)} of bankroll) in total slippage across ${fillCount} fill${fillCount === 1 ? "" : "s"}.`;
}

function shortMint(mint: string): string {
  if (mint.length <= 10) return mint;
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

function usd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function usdCompact(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "unavailable";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `$${(value / 1_000).toFixed(1)}k`;
  return usd(value);
}

function pct(value: number, digits = 2): string {
  const abs = Math.abs(value);
  const places = abs > 0 && abs < 10 ** -digits ? 4 : digits;
  return `${value.toFixed(places)}%`;
}

function formatUnitsCompact(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
