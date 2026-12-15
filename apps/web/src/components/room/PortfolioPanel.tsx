"use client";

import type { PortfolioMark } from "@chum/core";
import { Attribution } from "@/components/Attribution";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatPrice,
  formatUnits,
  formatUsd,
} from "@/lib/format";

interface PortfolioPanelProps {
  symbol: string;
  portfolio: PortfolioMark | null;
  cashUsd: number;
  startingBankrollUsd: number;
  alive: boolean;
  eliminatedRound: number | null;
}

export function PortfolioPanel({
  symbol,
  portfolio,
  cashUsd,
  startingBankrollUsd,
  alive,
  eliminatedRound,
}: PortfolioPanelProps) {
  const effectiveCash = portfolio?.cashUsd ?? cashUsd;
  const positionsMidValue = portfolio?.positionsMidValueUsd ?? 0;
  const positionsExitValue = portfolio?.positionsExitValueUsd ?? 0;
  const naiveMidEquity = effectiveCash + positionsMidValue;
  const rankedEquity = portfolio?.equityUsd ?? effectiveCash;
  const exitCostUsd = portfolio?.liquidationCostUsd ?? 0;
  const pnlUsd = portfolio?.pnlUsd ?? 0;
  const pnlPct = portfolio?.pnlPct ?? 0;
  const pnlTone = pnlUsd > 0 ? "text-accent" : pnlUsd < 0 ? "text-danger" : "text-ink";

  return (
    <section className="card overflow-hidden" aria-label="Your portfolio">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <p className="label">Your portfolio · private to you</p>
          <h2 className="mt-0.5 text-lg font-bold tracking-tight">
            Exit value vs mid value
          </h2>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${
            alive ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger"
          }`}
        >
          {alive
            ? "Active book"
            : `Frozen at cut${eliminatedRound ? ` (R${eliminatedRound})` : ""}`}
        </span>
      </div>

      <div className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-[#fafaf7] p-4">
            <p className="label">Mid value (display only)</p>
            <p className="num mt-1.5 text-2xl font-bold text-muted">
              {formatUsd(naiveMidEquity)}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Cash {formatUsd(effectiveCash)} + mid positions {formatUsd(positionsMidValue)}.
              Ignores exit slippage and fees.
            </p>
          </div>

          <div className="rounded-xl border border-ink/20 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="label text-ink">Exit value (ranked)</p>
              <span className={`num text-xs font-bold ${pnlTone}`}>
                {formatPct(pnlPct)}
              </span>
            </div>
            <p className="num mt-1.5 text-2xl font-bold">{formatUsd(rankedEquity)}</p>
            <p className="mt-1 text-[11px] text-muted">
              Cash {formatUsd(effectiveCash)} + exit positions {formatUsd(positionsExitValue)}.
              PnL{" "}
              <span className={`num font-semibold ${pnlTone}`}>
                {pnlUsd >= 0 ? "+" : ""}
                {formatUsd(pnlUsd)}
              </span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-line bg-[#fafaf7] px-4 py-3 text-xs">
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Available cash</p>
            <p className="num mt-0.5 font-bold">{formatUsd(effectiveCash)}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Exit cost gap</p>
            <p className={`num mt-0.5 font-bold ${exitCostUsd > 0 ? "text-danger" : ""}`}>
              −{formatUsd(exitCostUsd)}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Bankroll</p>
            <p className="num mt-0.5 font-bold">{formatUsd(startingBankrollUsd, 0)}</p>
          </div>
        </div>

        {(!portfolio || portfolio.positions.length === 0) ? (
          <div className="rounded-xl border border-dashed border-line bg-[#fafaf7] px-4 py-5 text-center text-xs text-muted">
            No open {symbol} position. Your equity is 100% paper cash.
          </div>
        ) : (
          <div className="space-y-3">
            {portfolio.positions.map((pos) => (
              <div key={pos.mint} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold">{symbol}</span>
                    <span className="num ml-2 text-xs text-muted">
                      {formatUnits(pos.units)} tokens
                    </span>
                  </div>
                  <span
                    className={`num text-xs font-bold ${
                      pos.unrealizedPnlUsd >= 0 ? "text-accent" : "text-danger"
                    }`}
                  >
                    Unrealised {pos.unrealizedPnlUsd >= 0 ? "+" : ""}
                    {formatUsd(pos.unrealizedPnlUsd)} ({formatPct(pos.unrealizedPnlPct)})
                  </span>
                </div>

                {!pos.priceable && (
                  <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
                    {pos.note ?? "Position cannot be priced and is marked to $0."}
                  </p>
                )}

                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Mid value</dt>
                    <dd className="num font-medium text-muted">{formatUsd(pos.midValueUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Exit value</dt>
                    <dd className="num font-bold">{formatUsd(pos.exitValueUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Exit price</dt>
                    <dd className="num font-medium">{formatPrice(pos.exitPrice)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Pool share</dt>
                    <dd className="num font-medium">
                      {formatPctUnsigned(pos.exitShareOfLiquidityPct, 3)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Cost basis</dt>
                    <dd className="num font-medium">{formatUsd(pos.costBasisUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Exit slippage</dt>
                    <dd className="num font-medium text-danger">
                      {formatPctUnsigned(pos.exitSlippagePct, 2)} ({formatUsd(pos.exitSlippageUsd)})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Exit fee</dt>
                    <dd className="num font-medium">{formatUsd(pos.exitFeeUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Mark time</dt>
                    <dd className="num font-medium">{formatDateTime(pos.markTimestamp)}</dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[10px] text-muted">
          <span>
            Exit value simulates liquidating 100% of your holdings in one trade against pool depth.
          </span>
          <Attribution />
        </div>
      </div>
    </section>
  );
}
