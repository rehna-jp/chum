"use client";

import { useEffect } from "react";
import type { CutMessage } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatPct,
  formatPctUnsigned,
  formatPrice,
  formatUnits,
  formatUsd,
} from "@/lib/format";

interface EliminationRevealModalProps {
  cut: CutMessage;
  symbol: string;
  viewerId?: string;
  onDismiss: () => void;
}

export function EliminationRevealModal({
  cut,
  symbol,
  viewerId,
  onDismiss,
}: EliminationRevealModalProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  const survivorCount = Math.max(0, cut.standings.length - cut.revealed.length);

  return (
    <div
      className="animate-reveal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cut-reveal-title"
    >
      <div className="animate-reveal-panel card max-h-[90vh] w-full max-w-2xl overflow-hidden border-line-strong shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4 sm:px-6">
          <div>
            <p className="label text-danger">Round {cut.round} cut settled</p>
            <h2 id="cut-reveal-title" className="mt-0.5 text-xl font-bold tracking-tight text-ink sm:text-2xl">
              Hidden books revealed
            </h2>
          </div>
          <span className="animate-reveal-stamp rounded-md border border-danger/40 bg-danger-soft px-3 py-1 text-xs font-bold uppercase tracking-wider text-danger">
            {cut.revealed.length} eliminated
          </span>
        </div>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto p-5 sm:p-6">
          <p className="text-xs leading-relaxed text-muted">
            Ranked on exit-value equity at round {cut.round}. Eliminated players&apos; books are now
            frozen and unsealed below; the {survivorCount} survivor(s) keep their positions hidden.
          </p>

          <div className="space-y-3.5">
            {cut.revealed.map((player, idx) => {
              const isYou = player.playerId === viewerId;
              return (
                <article
                  key={player.playerId}
                  style={{ animationDelay: `${120 + idx * 140}ms` }}
                  className={`animate-reveal-row rounded-xl border p-4 ${
                    isYou ? "border-danger bg-danger-soft/40" : "border-line bg-surface"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="num rounded bg-danger px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                          Exit #{player.exitOrder}
                        </span>
                        <h3 className="text-base font-bold text-ink">{player.displayName}</h3>
                        {isYou && (
                          <span className="rounded bg-cyan px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#05080d]">
                            You
                          </span>
                        )}
                        <span className="num text-xs text-muted">Rank #{player.sharedRank}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        Cash {formatUsd(player.cashUsd)} · Exit slippage + fees{" "}
                        <span className="num font-semibold text-danger">
                          {formatUsd(player.liquidationCostUsd)}
                        </span>
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="num text-lg font-bold text-ink">{formatUsd(player.equityUsd)}</p>
                      <p
                        className={`num text-xs font-bold ${
                          player.pnlUsd >= 0 ? "text-accent" : "text-danger"
                        }`}
                      >
                        {player.pnlUsd >= 0 ? "+" : ""}
                        {formatUsd(player.pnlUsd)} ({formatPct(player.pnlPct)})
                      </p>
                    </div>
                  </div>

                  {player.unpricedMints.length > 0 && (
                    <p className="mt-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-1.5 text-[11px] text-warn">
                      Unpriceable positions marked to $0: {player.unpricedMints.join(", ")}
                    </p>
                  )}

                  <div className="mt-3 border-t border-line pt-3">
                    <p className="label mb-2">Revealed positions at cut</p>
                    {player.positions.length === 0 ? (
                      <p className="text-xs text-muted">
                        Held 100% paper cash ({formatUsd(player.cashUsd)}).
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {player.positions.map((pos, posIdx) => (
                          <div
                            key={pos.mint}
                            style={{ animationDelay: `${220 + idx * 140 + posIdx * 90}ms` }}
                            className="animate-reveal-row rounded-lg border border-line bg-card px-3.5 py-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-ink">{symbol}</span>
                                <span className="num ml-2 text-muted">
                                  {formatUnits(pos.units)} units
                                </span>
                              </div>
                              <span
                                className={`num font-bold ${
                                  pos.unrealizedPnlUsd >= 0 ? "text-accent" : "text-danger"
                                }`}
                              >
                                {pos.unrealizedPnlUsd >= 0 ? "+" : ""}
                                {formatUsd(pos.unrealizedPnlUsd)} (
                                {formatPct(pos.unrealizedPnlPct)})
                              </span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                              <span>
                                Mid <span className="num">{formatUsd(pos.midValueUsd)}</span> → Exit{" "}
                                <span className="num font-semibold text-ink">
                                  {formatUsd(pos.exitValueUsd)}
                                </span>
                              </span>
                              <span>
                                Exit price <span className="num">{formatPrice(pos.exitPrice)}</span>
                              </span>
                              <span>
                                Slippage{" "}
                                <span className="num text-danger">
                                  {formatPctUnsigned(pos.exitSlippagePct, 2)} (
                                  {formatUsd(pos.exitSlippageUsd)})
                                </span>
                              </span>
                              <span>
                                Pool share{" "}
                                <span className="num">
                                  {formatPctUnsigned(pos.exitShareOfLiquidityPct, 3)}
                                </span>
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-5 py-4 sm:px-6">
          <Attribution />
          <button type="button" className="btn-primary" onClick={onDismiss}>
            {cut.gameOver ? "View winner podium →" : "Continue match"}
          </button>
        </div>
      </div>
    </div>
  );
}
