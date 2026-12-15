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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3.5 sm:px-5">
        <div>
          <p className="label text-cyan">Your portfolio · private to you</p>
          <h2 className="mt-0.5 text-base font-bold tracking-tight text-ink">
            Mid value vs Exit value (ranked)
          </h2>
        </div>
        <span
          className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            alive
              ? "border-accent/30 bg-accent-soft text-accent"
              : "border-danger/30 bg-danger-soft text-danger"
          }`}
        >
          {alive
            ? "Active book"
            : `Frozen at cut${eliminatedRound ? ` (R${eliminatedRound})` : ""}`}
        </span>
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="panel-inset p-3.5">
            <p className="label">Mid value (illusion)</p>
            <p className="num mt-1 text-xl font-bold text-muted">{formatUsd(naiveMidEquity)}</p>
            <p className="mt-1 text-[11px] text-subtle">
              Cash {formatUsd(effectiveCash)} + mid {formatUsd(positionsMidValue)}. Ignores exit
              slippage.
            </p>
          </div>

          <div className="rounded-lg border border-cyan/35 bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="label text-cyan">Exit value (real score)</p>
              <span className={`num text-xs font-bold ${pnlTone}`}>{formatPct(pnlPct)}</span>
            </div>
            <p className="num mt-1 text-xl font-bold text-ink">{formatUsd(rankedEquity)}</p>
            <p className="mt-1 text-[11px] text-muted">
              Cash {formatUsd(effectiveCash)} + exit {formatUsd(positionsExitValue)}. PnL{" "}
              <span className={`num font-semibold ${pnlTone}`}>
                {pnlUsd >= 0 ? "+" : ""}
                {formatUsd(pnlUsd)}
              </span>
            </p>
          </div>
        </div>

        <div className="panel-inset grid grid-cols-3 gap-3 px-3.5 py-2.5 text-xs">
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Available cash</p>
            <p className="num mt-0.5 font-bold text-ink">{formatUsd(effectiveCash)}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Exit cost gap</p>
            <p className={`num mt-0.5 font-bold ${exitCostUsd > 0 ? "text-danger" : "text-ink"}`}>
              −{formatUsd(exitCostUsd)}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted">Start cash</p>
            <p className="num mt-0.5 font-bold text-ink">{formatUsd(startingBankrollUsd, 0)}</p>
          </div>
        </div>

        {!portfolio || portfolio.positions.length === 0 ? (
          <div className="panel-inset border-dashed px-4 py-5 text-center text-xs text-muted">
            No open {symbol} position. Your equity is 100% paper cash.
          </div>
        ) : (
          <div className="space-y-2.5">
            {portfolio.positions.map((pos) => (
              <div key={pos.mint} className="panel-inset p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold text-ink">{symbol}</span>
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
                  <p className="mt-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
                    {pos.note ?? "Position cannot be priced and is marked to $0."}
                  </p>
                )}

                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-2.5 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Mid value</dt>
                    <dd className="num font-medium text-muted">{formatUsd(pos.midValueUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Exit value</dt>
                    <dd className="num font-bold text-ink">{formatUsd(pos.exitValueUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Exit price</dt>
                    <dd className="num font-medium text-ink">{formatPrice(pos.exitPrice)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Pool share</dt>
                    <dd className="num font-medium text-ink">
                      {formatPctUnsigned(pos.exitShareOfLiquidityPct, 3)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Cost basis</dt>
                    <dd className="num font-medium text-ink">{formatUsd(pos.costBasisUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Exit slip</dt>
                    <dd className="num font-medium text-danger">
                      {formatPctUnsigned(pos.exitSlippagePct, 2)} ({formatUsd(pos.exitSlippageUsd)})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Exit fee</dt>
                    <dd className="num font-medium text-ink">{formatUsd(pos.exitFeeUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-subtle">Mark time</dt>
                    <dd className="num font-medium text-muted">{formatDateTime(pos.markTimestamp)}</dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-[10px] text-subtle">
          <span>Exit value simulates selling 100% of your holdings in one trade.</span>
          <Attribution />
        </div>
      </div>
    </section>
  );
}
