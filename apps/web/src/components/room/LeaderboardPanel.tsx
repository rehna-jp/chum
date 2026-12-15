"use client";

import { useState } from "react";
import type { PortfolioMark } from "@chum/core";
import type { CutMessage, PublicRoomState } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatPct,
  formatPctUnsigned,
  formatUnits,
  formatUsd,
  shortAddress,
} from "@/lib/format";
import type { EliminatedRecord } from "@/lib/room-state";

interface LeaderboardPanelProps {
  room: PublicRoomState;
  portfolio: PortfolioMark | null;
  cutHistory: CutMessage[];
  eliminatedByPlayerId: Record<string, EliminatedRecord>;
  onOpenReveal: (cut: CutMessage) => void;
}

export function LeaderboardPanel({
  room,
  portfolio,
  cutHistory,
  eliminatedByPlayerId,
  onOpenReveal,
}: LeaderboardPanelProps) {
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const viewerId = room.you?.playerId;
  const latestCut = cutHistory[0] ?? null;
  const playersById = new Map(room.players.map((player) => [player.id, player]));

  const latestRankById = new Map(
    (latestCut?.standings ?? []).map((standing) => [standing.playerId, standing]),
  );

  const orderedPlayers = [...room.players].sort((a, b) => {
    const sa = latestRankById.get(a.id);
    const sb = latestRankById.get(b.id);
    if (sa && sb) return sa.rank - sb.rank;
    if (sa) return -1;
    if (sb) return 1;
    const ea = eliminatedByPlayerId[a.id];
    const eb = eliminatedByPlayerId[b.id];
    if (ea && eb && ea.round !== eb.round) return eb.round - ea.round;
    if (ea && eb) return ea.player.rank - eb.player.rank;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return a.joinIndex - b.joinIndex;
  });

  const revealedList = Object.values(eliminatedByPlayerId).sort(
    (a, b) => b.round - a.round || a.player.exitOrder - b.player.exitOrder,
  );

  return (
    <section className="card overflow-hidden" aria-label="Standings and hidden books">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3.5 sm:px-5">
        <div>
          <p className="label text-cyan">Standings &amp; hidden books</p>
          <p className="mt-0.5 text-xs font-semibold text-ink">
            {latestCut
              ? `Ranked at round ${latestCut.round} cut`
              : "Opponents' positions stay hidden until a cut"}
          </p>
        </div>
        {latestCut && latestCut.revealed.length > 0 && (
          <button
            type="button"
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => onOpenReveal(latestCut)}
          >
            Replay cut reveal
          </button>
        )}
      </div>

      <div className="divide-y divide-line">
        {orderedPlayers.map((player) => {
          const isYou = player.id === viewerId;
          const standing = latestRankById.get(player.id);
          const eliminated = eliminatedByPlayerId[player.id];

          return (
            <div key={player.id} className="px-4 py-3 sm:px-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {standing ? (
                      <span className="num inline-flex min-w-7 items-center justify-center rounded bg-surface px-1.5 py-0.5 text-xs font-bold text-ink">
                        #{standing.sharedRank}
                      </span>
                    ) : eliminated ? (
                      <span className="num inline-flex min-w-7 items-center justify-center rounded bg-danger-soft px-1.5 py-0.5 text-[11px] font-bold text-danger">
                        R{eliminated.round}
                      </span>
                    ) : (
                      <span className="num inline-flex min-w-7 items-center justify-center rounded bg-surface px-1.5 py-0.5 text-[11px] text-subtle">
                        —
                      </span>
                    )}

                    <span className="truncate text-sm font-semibold text-ink">
                      {player.displayName}
                    </span>

                    {isYou && (
                      <span className="rounded bg-cyan px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#05080d]">
                        You
                      </span>
                    )}
                    {player.isHost && (
                      <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-accent">
                        Host
                      </span>
                    )}
                    {player.wallet && (
                      <span
                        className="num rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-muted"
                        title={`Verified devnet wallet: ${player.wallet}`}
                      >
                        {shortAddress(player.wallet, 4)}
                      </span>
                    )}
                    {standing?.tied && (
                      <span className="rounded bg-warn-soft px-1.5 py-0.5 text-[10px] font-semibold text-warn">
                        Tied
                      </span>
                    )}
                    {!player.connected && (
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-subtle">
                        Offline
                      </span>
                    )}
                  </div>

                  <p className="mt-1 text-[11px] text-muted">
                    {player.alive ? (
                      isYou ? (
                        "Your live exit-value book is visible to you only."
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-subtle">
                          <span aria-hidden>■</span> Positions hidden until cut
                        </span>
                      )
                    ) : eliminated ? (
                      <span className="text-danger">
                        Cut in round {eliminated.round} · positions unsealed below
                      </span>
                    ) : (
                      "Eliminated / forfeited · book hidden"
                    )}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  {eliminated ? (
                    <>
                      <p className="num text-sm font-bold text-muted">
                        {formatUsd(eliminated.player.equityUsd)}
                      </p>
                      <p
                        className={`num text-[11px] font-semibold ${
                          eliminated.player.pnlUsd >= 0 ? "text-accent" : "text-danger"
                        }`}
                      >
                        {formatPct(eliminated.player.pnlPct)} (frozen)
                      </p>
                    </>
                  ) : standing ? (
                    <>
                      <p className="num text-sm font-bold text-ink">
                        {formatUsd(standing.equityUsd)}
                      </p>
                      <p
                        className={`num text-[11px] font-semibold ${
                          standing.pnlUsd >= 0 ? "text-accent" : "text-danger"
                        }`}
                      >
                        {formatPct(standing.pnlPct)}
                      </p>
                    </>
                  ) : isYou && portfolio ? (
                    <>
                      <p className="num text-sm font-bold text-ink">
                        {formatUsd(portfolio.equityUsd)}
                      </p>
                      <p
                        className={`num text-[11px] font-semibold ${
                          portfolio.pnlUsd >= 0 ? "text-accent" : "text-danger"
                        }`}
                      >
                        {formatPct(portfolio.pnlPct)} (live)
                      </p>
                    </>
                  ) : (
                    <span className="rounded border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-subtle">
                      Hidden
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {revealedList.length > 0 && (
        <div className="border-t border-line bg-surface px-4 py-3.5 sm:px-5">
          <p className="label mb-2">Revealed eliminated books ({revealedList.length})</p>
          <div className="space-y-2">
            {revealedList.map(({ round, player }) => {
              const isOpen = expandedPlayerId === player.playerId;
              const label =
                playersById.get(player.playerId)?.displayName ?? player.displayName;
              return (
                <div
                  key={player.playerId}
                  className="overflow-hidden rounded-lg border border-line bg-card"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedPlayerId(isOpen ? null : player.playerId)}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs hover:bg-surface-hover"
                  >
                    <div>
                      <span className="font-bold text-ink">{label}</span>
                      <span className="ml-2 text-muted">
                        Cut R{round} · rank #{player.sharedRank}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="num font-semibold text-ink">
                        {formatUsd(player.equityUsd)}
                      </span>
                      <span className="text-cyan">{isOpen ? "Hide" : "Positions"}</span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-line bg-surface px-3.5 py-3 text-xs">
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-muted">
                        <span>Cash: {formatUsd(player.cashUsd)}</span>
                        <span>Liquidation cost: {formatUsd(player.liquidationCostUsd)}</span>
                      </div>
                      {player.positions.length === 0 ? (
                        <p className="mt-2 text-[11px] text-muted">
                          Held 100% paper cash at elimination.
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {player.positions.map((pos) => (
                            <li
                              key={pos.mint}
                              className="flex items-center justify-between gap-2 rounded-lg border border-line bg-card px-2.5 py-2"
                            >
                              <div>
                                <span className="num font-semibold text-ink">
                                  {formatUnits(pos.units)} {room.token.symbol}
                                </span>
                                <span className="block text-[10px] text-muted">
                                  Mid {formatUsd(pos.midValueUsd)} → Exit{" "}
                                  {formatUsd(pos.exitValueUsd)} (
                                  {formatPctUnsigned(pos.exitSlippagePct, 2)} slip)
                                </span>
                              </div>
                              <span
                                className={`num font-semibold ${
                                  pos.unrealizedPnlUsd >= 0 ? "text-accent" : "text-danger"
                                }`}
                              >
                                {pos.unrealizedPnlUsd >= 0 ? "+" : ""}
                                {formatUsd(pos.unrealizedPnlUsd)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface/60 px-4 py-2 text-[10px] text-subtle sm:px-5">
        <span>Standings ranked on exit-value equity.</span>
        <Attribution />
      </div>
    </section>
  );
}
