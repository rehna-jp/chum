"use client";

import type { PublicTokenSummary, RiskReport } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatUsd,
  formatUsdCompact,
  shortAddress,
} from "@/lib/format";

interface RiskReportPanelProps {
  report: RiskReport | null;
  token: PublicTokenSummary;
  startingBankrollUsd: number;
  viewerIsWinner: boolean;
  eliminatedRound: number | null;
  fallbackEquityUsd: number;
  fallbackPnlUsd: number;
  fallbackPnlPct: number;
  fallbackFillCount: number;
}

export function RiskReportPanel({
  report,
  token,
  startingBankrollUsd,
  viewerIsWinner,
  eliminatedRound,
  fallbackEquityUsd,
  fallbackPnlUsd,
  fallbackPnlPct,
  fallbackFillCount,
}: RiskReportPanelProps) {
  const equityUsd = report?.finalEquityUsd ?? fallbackEquityUsd;
  const pnlUsd = report?.finalPnlUsd ?? fallbackPnlUsd;
  const pnlPct = report?.finalPnlPct ?? fallbackPnlPct;
  const fillCount = report?.fillCount ?? fallbackFillCount;

  const statusHeadline = viewerIsWinner
    ? "Finished in the winners"
    : eliminatedRound !== null
      ? `Eliminated at round ${eliminatedRound}`
      : "Post-game risk report";

  return (
    <section className="card overflow-hidden" aria-label="Post-game risk report">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <p className="label">Post-game risk report · private to you</p>
          <h2 className="mt-0.5 text-lg font-bold tracking-tight">{statusHeadline}</h2>
        </div>
        <Attribution />
      </div>

      <div className="space-y-5 p-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <dt className="label">Final exit equity</dt>
            <dd className="num mt-1 text-lg font-bold">{formatUsd(equityUsd)}</dd>
            <p className="mt-0.5 text-[10px] text-muted">
              From {formatUsd(startingBankrollUsd, 0)} paper bankroll
            </p>
          </div>
          <div>
            <dt className="label">Net PnL (exit-marked)</dt>
            <dd
              className={`num mt-1 text-lg font-bold ${
                pnlUsd > 0 ? "text-accent" : pnlUsd < 0 ? "text-danger" : "text-ink"
              }`}
            >
              {pnlUsd >= 0 ? "+" : ""}
              {formatUsd(pnlUsd)} ({formatPct(pnlPct)})
            </dd>
            <p className="mt-0.5 text-[10px] text-muted">
              Realized + exit-marked open PnL
            </p>
          </div>
          <div>
            <dt className="label">Trades placed</dt>
            <dd className="num mt-1 text-lg font-bold">{fillCount}</dd>
            <p className="mt-0.5 text-[10px] text-muted">Paper market orders</p>
          </div>
          <div>
            <dt className="label">Total execution drag</dt>
            <dd className="num mt-1 text-lg font-bold text-danger">
              {report ? formatUsd(report.slippage.totalExecutionCostUsd) : "unavailable"}
            </dd>
            {report && (
              <p className="num mt-0.5 text-[10px] text-muted">
                {formatUsd(report.slippage.totalSlippageUsd)} slippage ·{" "}
                {formatUsd(report.slippage.totalFeeUsd)} fees
              </p>
            )}
          </div>
        </dl>

        {!report ? (
          <div className="rounded-xl border border-dashed border-line bg-[#fafaf7] px-4 py-4 text-xs text-muted">
            Detailed risk report data is unavailable for this session.
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-ink/15 bg-[#fafaf7] px-4 py-3.5">
              <p className="label text-ink">Takeaway</p>
              <p className="mt-1 text-sm font-medium leading-relaxed text-ink">
                {report.takeaway}
              </p>
            </div>

            {report.unpricedMints.length > 0 && (
              <div className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
                Unpriceable holdings at finish marked to $0.00 rather than guessed:{" "}
                <span className="num font-semibold">{report.unpricedMints.join(", ")}</span>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              {/* 1. Total slippage cost */}
              <article className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="label">Total slippage cost</p>
                    <p className="num mt-1.5 text-2xl font-bold text-danger">
                      {formatUsd(report.slippage.totalSlippageUsd)}
                    </p>
                    <p className="num mt-0.5 text-xs font-semibold text-muted">
                      {formatPctUnsigned(report.slippage.totalSlippagePctOfBankroll, 2)} of{" "}
                      {formatUsd(report.startingBankrollUsd, 0)} bankroll
                    </p>
                  </div>
                  <span className="num rounded-full border border-line bg-[#fafaf7] px-2.5 py-1 text-[10px] font-semibold text-muted">
                    {report.slippage.fillCount} fill{report.slippage.fillCount === 1 ? "" : "s"}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-[11px]">
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Executed impact</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {formatUsd(report.slippage.executedSlippageUsd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Exit-mark impact</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {formatUsd(report.slippage.liquidationSlippageUsd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Swap fees (sep.)</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {formatUsd(report.slippage.totalFeeUsd)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 rounded-lg bg-[#fafaf7] px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">Assumption: </span>
                  {report.slippage.assumption}
                </p>
              </article>

              {/* 2. Largest concentration and token liquidity */}
              <article className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="label">Largest concentration</p>
                    <p className="num mt-1.5 text-2xl font-bold">
                      {formatPctUnsigned(report.largestConcentration.peakConcentrationPct, 1)}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-muted">
                      {report.largestConcentration.mint
                        ? `${
                            report.largestConcentration.symbol ??
                            shortAddress(report.largestConcentration.mint)
                          } · Pool liquidity ${formatUsdCompact(report.largestConcentration.liquidityUsd)}`
                        : "100% paper cash · No token held"}
                    </p>
                  </div>
                  <span className="rounded-full border border-line bg-[#fafaf7] px-2.5 py-1 text-[10px] font-semibold uppercase text-muted">
                    {report.largestConcentration.basis === "open_at_end"
                      ? "Open at end"
                      : report.largestConcentration.basis === "peak_during_game"
                        ? "Peak in game"
                        : "Flat"}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-[11px]">
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Token liquidity</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {report.largestConcentration.liquidityUsd !== null
                        ? formatUsd(report.largestConcentration.liquidityUsd, 0)
                        : "n/a"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Final share</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {formatPctUnsigned(report.largestConcentration.finalConcentrationPct, 1)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted">Peak position</dt>
                    <dd className="num mt-0.5 font-semibold">
                      {formatUsd(report.largestConcentration.positionExitValueUsd)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 rounded-lg bg-[#fafaf7] px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">Assumption: </span>
                  {report.largestConcentration.assumption}
                  {token.liquidityIsSnapshot && report.largestConcentration.mint
                    ? ` Snapshot reserve fetched ${formatDateTime(token.liquidityFetchedAt)}.`
                    : ""}
                </p>
              </article>

              {/* 3. Liquidity-adjusted exposure */}
              <article className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="label">Liquidity-adjusted exposure</p>
                    <p className="num mt-1.5 text-2xl font-bold">
                      {formatPctUnsigned(report.maxPoolSharePct, 3)}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      Peak share of pool liquidity held at once
                    </p>
                  </div>
                  <span className="num rounded-full border border-line bg-[#fafaf7] px-2.5 py-1 text-[10px] font-semibold text-muted">
                    {report.liquidityExposure.length} position
                    {report.liquidityExposure.length === 1 ? "" : "s"}
                  </span>
                </div>

                {report.liquidityExposure.length === 0 ? (
                  <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
                    No pool exposure opened during this game.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2 border-t border-line pt-3">
                    {report.liquidityExposure.map((entry) => (
                      <li
                        key={entry.mint}
                        className="rounded-lg border border-line bg-[#fafaf7] px-3 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold">
                              {entry.symbol ?? shortAddress(entry.mint)}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                entry.status === "open"
                                  ? "bg-accent-soft text-accent"
                                  : entry.status === "unpriceable"
                                    ? "bg-warn-soft text-warn"
                                    : "bg-paper text-muted"
                              }`}
                            >
                              {entry.status}
                            </span>
                          </div>
                          <span className="num font-bold">
                            Peak {formatPctUnsigned(entry.peakPoolSharePct, 3)} of pool
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                          <span>
                            Peak notional:{" "}
                            <span className="num font-medium text-ink">
                              {formatUsd(entry.peakMidValueUsd)}
                            </span>
                          </span>
                          <span>
                            Pool liquidity:{" "}
                            <span className="num font-medium text-ink">
                              {formatUsdCompact(entry.liquidityUsd)}
                            </span>
                          </span>
                          {entry.status === "open" && (
                            <>
                              <span>
                                Final share:{" "}
                                <span className="num font-medium text-ink">
                                  {formatPctUnsigned(entry.finalPoolSharePct, 3)}
                                </span>
                              </span>
                              <span>
                                Exit slippage:{" "}
                                <span className="num font-medium text-danger">
                                  {formatPctUnsigned(entry.finalExitSlippagePct, 2)} (
                                  {formatUsd(entry.finalExitSlippageUsd)})
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                        <p className="mt-1 text-[10px] text-muted">{entry.assumption}</p>
                      </li>
                    ))}
                  </ul>
                )}

                <p className="mt-3 rounded-lg bg-[#fafaf7] px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">Assumption: </span>
                  {report.liquidityExposureAssumption}
                </p>
              </article>

              {/* 4. Best and worst decision */}
              <article className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="label">Best &amp; worst decision</p>
                    <p className="mt-1 text-xs text-muted">
                      Ranked by realized sell PnL and exit-marked open PnL
                    </p>
                  </div>
                  <span className="num rounded-full border border-line bg-[#fafaf7] px-2.5 py-1 text-[10px] font-semibold text-muted">
                    {report.decisions.evaluatedCount} evaluated
                  </span>
                </div>

                <div className="mt-3 grid gap-2.5 border-t border-line pt-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-[#fafaf7] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="label text-accent">Best decision</span>
                      {report.decisions.best && (
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                          {report.decisions.best.kind === "realized_sell"
                            ? "Realized"
                            : "Marked"}
                        </span>
                      )}
                    </div>
                    {report.decisions.best ? (
                      <>
                        <p
                          className={`num mt-1.5 text-base font-bold ${
                            report.decisions.best.pnlUsd >= 0 ? "text-accent" : "text-danger"
                          }`}
                        >
                          {report.decisions.best.pnlUsd >= 0 ? "+" : ""}
                          {formatUsd(report.decisions.best.pnlUsd)} (
                          {formatPct(report.decisions.best.pnlPct)})
                        </p>
                        <p className="mt-1 text-[11px] font-medium text-ink">
                          {report.decisions.best.summary}
                        </p>
                        <p className="num mt-0.5 text-[10px] text-muted">
                          Basis {formatUsd(report.decisions.best.costBasisUsd)} →{" "}
                          {formatUsd(report.decisions.best.valueUsd)}
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-muted">
                        {report.decisions.evaluatedCount === 0
                          ? "No trades placed."
                          : "No profitable trade or open holding."}
                      </p>
                    )}
                  </div>

                  <div className="rounded-lg border border-line bg-[#fafaf7] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="label text-danger">Worst decision</span>
                      {report.decisions.worst && (
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                          {report.decisions.worst.kind === "realized_sell"
                            ? "Realized"
                            : "Marked"}
                        </span>
                      )}
                    </div>
                    {report.decisions.worst ? (
                      <>
                        <p
                          className={`num mt-1.5 text-base font-bold ${
                            report.decisions.worst.pnlUsd >= 0 ? "text-accent" : "text-danger"
                          }`}
                        >
                          {report.decisions.worst.pnlUsd >= 0 ? "+" : ""}
                          {formatUsd(report.decisions.worst.pnlUsd)} (
                          {formatPct(report.decisions.worst.pnlPct)})
                        </p>
                        <p className="mt-1 text-[11px] font-medium text-ink">
                          {report.decisions.worst.summary}
                        </p>
                        <p className="num mt-0.5 text-[10px] text-muted">
                          Basis {formatUsd(report.decisions.worst.costBasisUsd)} →{" "}
                          {formatUsd(report.decisions.worst.valueUsd)}
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-muted">
                        {report.decisions.evaluatedCount === 0
                          ? "No trades placed."
                          : "No losing trade or open holding."}
                      </p>
                    )}
                  </div>
                </div>

                <p className="num mt-2.5 text-[11px] text-muted">
                  Realized ({report.decisions.totalRealizedPnlUsd >= 0 ? "+" : ""}
                  {formatUsd(report.decisions.totalRealizedPnlUsd)}) + Marked (
                  {report.decisions.totalMarkedPnlUsd >= 0 ? "+" : ""}
                  {formatUsd(report.decisions.totalMarkedPnlUsd)}) ={" "}
                  {report.finalPnlUsd >= 0 ? "+" : ""}
                  {formatUsd(report.finalPnlUsd)}
                </p>

                <p className="mt-2.5 rounded-lg bg-[#fafaf7] px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">Assumption: </span>
                  {report.decisions.assumption}
                </p>
              </article>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
