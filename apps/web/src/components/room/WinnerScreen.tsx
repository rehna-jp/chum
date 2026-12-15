"use client";

import { useState } from "react";
import Link from "next/link";
import type { PortfolioMark } from "@chum/core";
import type {
  CutMessage,
  GameOverMessage,
  MemoReceipt,
  PublicRoomState,
  RiskReport,
} from "@chum/protocol";
import { devnetExplorerTxUrl } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatUnits,
  formatUsd,
  shortAddress,
} from "@/lib/format";
import type { EliminatedRecord, RoomFillEntry } from "@/lib/room-state";
import { RiskReportPanel } from "./RiskReportPanel";

interface WinnerScreenProps {
  room: PublicRoomState;
  gameOver: GameOverMessage;
  portfolio: PortfolioMark | null;
  memoReceipt: MemoReceipt | null;
  riskReport: RiskReport | null;
  fills: RoomFillEntry[];
  cutHistory: CutMessage[];
  eliminatedByPlayerId: Record<string, EliminatedRecord>;
  onOpenReveal: (cut: CutMessage) => void;
  onLeaveToLobby: () => void;
}

/**
 * The devnet Memo receipt (spec 6.7). It shows the hash the server committed to
 * and, only when a real transaction confirmed, the signature with an explorer
 * link. A failure is displayed as a failure, with the memo it would have used.
 */
function MemoReceiptPanel({
  receipt,
  roomId,
}: {
  receipt: MemoReceipt | null;
  roomId: string;
}) {
  if (receipt === null) {
    return (
      <section className="card p-5" aria-label="Devnet memo receipt">
        <p className="label">Devnet memo receipt</p>
        <p className="mt-1 text-sm text-muted">
          The server is writing the final standings hash for room {roomId} to Solana devnet as a
          Memo transaction. This appears here once the transaction confirms.
        </p>
      </section>
    );
  }

  const sent = receipt.status === "sent" && receipt.signature !== null;
  const tone = sent ? "text-accent" : receipt.status === "failed" ? "text-danger" : "text-warn";
  const chip = sent
    ? "bg-accent-soft text-accent"
    : receipt.status === "failed"
      ? "bg-danger-soft text-danger"
      : "bg-warn-soft text-warn";

  return (
    <section className="card overflow-hidden" aria-label="Devnet memo receipt">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <p className="label">Devnet memo receipt</p>
          <p className="mt-0.5 text-sm font-semibold">
            Room {receipt.roomId} · {receipt.playerCount} final standings
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${chip}`}>
          {sent ? "Confirmed on devnet" : receipt.status}
        </span>
      </div>

      <div className="space-y-3 px-5 py-4 text-xs">
        <div>
          <p className="text-[11px] font-semibold text-muted">Memo written on-chain</p>
          <code className="mt-1 block break-all rounded-lg border border-line bg-[#fafaf7] px-3 py-2 font-mono text-[11px] text-ink">
            {receipt.memo}
          </code>
        </div>

        <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-muted">Standings sha256</dt>
          <dd className="num break-all font-semibold" title={receipt.standingsHash}>
            {receipt.standingsHash}
          </dd>
          <dt className="text-muted">Program</dt>
          <dd className="num break-all">Memo · {shortAddress(receipt.programId, 6)}</dd>
          <dt className="text-muted">Fee payer</dt>
          <dd className="num break-all">
            {receipt.feePayer === null ? "—" : receipt.feePayer}
          </dd>
          {sent && (
            <>
              <dt className="text-muted">Signature</dt>
              <dd className="num break-all font-semibold">{receipt.signature}</dd>
              <dt className="text-muted">Confirmed</dt>
              <dd className="num">
                {receipt.sentAt === null ? "—" : formatDateTime(receipt.sentAt)}
              </dd>
            </>
          )}
        </dl>

        {sent && receipt.signature !== null ? (
          <a
            href={devnetExplorerTxUrl(receipt.signature)}
            target="_blank"
            rel="noreferrer"
            className="btn-ghost inline-flex"
          >
            View transaction on Solana Explorer ↗
          </a>
        ) : (
          <p className={`rounded-lg border border-line bg-[#fafaf7] px-3 py-2 leading-relaxed ${tone}`}>
            {receipt.status === "failed" ? "No memo was written. " : "No transaction was signed. "}
            {receipt.error ?? "The server did not provide a reason."}
          </p>
        )}

        <p className="text-[11px] leading-relaxed text-muted">
          Devnet only. The Memo transaction commits to a hash of the final standings; it moves no
          tokens, pays no winnings and has no monetary value. The hash covers every seated player,
          including eliminated players at their frozen cut marks.
        </p>
      </div>
    </section>
  );
}

export function WinnerScreen({
  room,
  gameOver,
  portfolio,
  memoReceipt,
  riskReport,
  fills,
  cutHistory,
  eliminatedByPlayerId,
  onOpenReveal,
  onLeaveToLobby,
}: WinnerScreenProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const viewerId = room.you?.playerId;
  const viewerIsWinner =
    viewerId !== undefined &&
    gameOver.winners.some((winner) => winner.playerId === viewerId);
  const viewerEliminated =
    viewerId !== undefined ? eliminatedByPlayerId[viewerId] : undefined;
  const effectiveReport = riskReport ?? room.you?.riskReport ?? null;

  const eliminatedSorted = Object.values(eliminatedByPlayerId).sort(
    (a, b) => b.round - a.round || a.player.rank - b.player.rank,
  );

  const latestCut = cutHistory[0] ?? null;

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-accent-soft px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-accent">
              Game finished · {gameOver.roundsPlayed} rounds
            </span>
            <span className="num rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
              Room {room.id}
            </span>
          </div>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            {gameOver.winners.length === 1
              ? `${gameOver.winners[0]?.displayName} wins`
              : `${gameOver.winners.length} winners standing`}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {gameOver.scenario.label} · {gameOver.scenario.symbol} (
            {formatPct(gameOver.scenario.changePct)}{" "}
            {room.mode === "live" ? "across live session" : "across window"})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {latestCut && latestCut.revealed.length > 0 && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onOpenReveal(latestCut)}
            >
              Final cut reveal
            </button>
          )}
          <Link href={`/token/${room.token.mint}`} className="btn-ghost">
            Inspect {room.token.symbol} chart
          </Link>
          <button type="button" className="btn-primary" onClick={onLeaveToLobby}>
            Back to rooms
          </button>
        </div>
      </header>

      <section aria-label="Winners podium">
        <p className="label mb-3">Winners (ranked on exit value)</p>
        {gameOver.winners.length === 0 ? (
          <div className="card p-6 text-sm text-muted">No survivors finished this room.</div>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {gameOver.winners.map((winner) => {
              const isYou = winner.playerId === viewerId;
              return (
                <div
                  key={winner.playerId}
                  className={`card p-5 ${
                    winner.sharedRank === 1
                      ? "border-accent bg-[#f8fbf9]"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`num rounded-full px-2.5 py-1 text-xs font-bold ${
                        winner.sharedRank === 1
                          ? "bg-accent text-white"
                          : "bg-paper text-ink"
                      }`}
                    >
                      #{winner.sharedRank}
                      {winner.tied ? " (tied)" : ""}
                    </span>
                    {isYou && (
                      <span className="rounded bg-ink px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        You
                      </span>
                    )}
                  </div>
                  <h2 className="mt-3 text-xl font-bold tracking-tight">{winner.displayName}</h2>
                  {(() => {
                    const wallet = room.players.find((p) => p.id === winner.playerId)?.wallet;
                    return wallet ? (
                      <p className="num mt-0.5 text-[11px] text-muted" title={wallet}>
                        Devnet wallet {shortAddress(wallet, 5)}
                      </p>
                    ) : null;
                  })()}
                  <p className="num mt-2 text-2xl font-bold">{formatUsd(winner.equityUsd)}</p>
                  <p
                    className={`num mt-0.5 text-xs font-bold ${
                      winner.pnlUsd >= 0 ? "text-accent" : "text-danger"
                    }`}
                  >
                    {winner.pnlUsd >= 0 ? "+" : ""}
                    {formatUsd(winner.pnlUsd)} ({formatPct(winner.pnlPct)})
                  </p>
                  <p className="mt-3 border-t border-line pt-2.5 text-[11px] text-muted">
                    Winning survivors&apos; positions remain hidden per game rules.
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <MemoReceiptPanel receipt={memoReceipt} roomId={room.id} />

      {room.you && (
        <RiskReportPanel
          report={effectiveReport}
          token={room.token}
          startingBankrollUsd={room.startingBankrollUsd}
          viewerIsWinner={viewerIsWinner}
          eliminatedRound={viewerEliminated?.round ?? null}
          fallbackEquityUsd={portfolio?.equityUsd ?? room.you.cashUsd}
          fallbackPnlUsd={portfolio?.pnlUsd ?? 0}
          fallbackPnlPct={portfolio?.pnlPct ?? 0}
          fallbackFillCount={room.you.fillCount || fills.length}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card overflow-hidden" aria-label="Final surviving standings">
          <div className="border-b border-line px-5 py-4">
            <p className="label">Surviving standings</p>
            <p className="mt-0.5 text-sm font-semibold">
              {gameOver.standings.length} survivor(s) at game end
            </p>
          </div>
          <ul className="divide-y divide-line">
            {gameOver.standings.map((standing) => (
              <li
                key={standing.playerId}
                className="flex items-center justify-between gap-3 px-5 py-3 text-sm"
              >
                <div className="flex items-center gap-2.5">
                  <span className="num rounded bg-paper px-2 py-0.5 text-xs font-bold">
                    #{standing.sharedRank}
                  </span>
                  <span className="font-semibold">{standing.displayName}</span>
                  {standing.playerId === viewerId && (
                    <span className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                      You
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <span className="num font-bold">{formatUsd(standing.equityUsd)}</span>
                  <span
                    className={`num block text-xs ${
                      standing.pnlUsd >= 0 ? "text-accent" : "text-danger"
                    }`}
                  >
                    {formatPct(standing.pnlPct)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="card overflow-hidden" aria-label="Eliminated players and revealed books">
          <div className="border-b border-line px-5 py-4">
            <p className="label">Eliminated players</p>
            <p className="mt-0.5 text-sm font-semibold">
              Frozen cut marks &amp; revealed positions
            </p>
          </div>
          {eliminatedSorted.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-muted">
              No players were eliminated by cuts in this game.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {eliminatedSorted.map(({ round, player }) => {
                const isOpen = expandedId === player.playerId;
                return (
                  <li key={player.playerId} className="px-5 py-3">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : player.playerId)}
                      className="flex w-full items-center justify-between gap-3 text-left"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="num rounded bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger">
                            Cut R{round}
                          </span>
                          <span className="text-sm font-semibold">{player.displayName}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          Rank #{player.sharedRank} · Liq cost{" "}
                          {formatUsd(player.liquidationCostUsd)}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="num text-sm font-bold">{formatUsd(player.equityUsd)}</span>
                        <span
                          className={`num block text-xs ${
                            player.pnlUsd >= 0 ? "text-accent" : "text-danger"
                          }`}
                        >
                          {formatPct(player.pnlPct)} · {isOpen ? "Hide" : "Show book"}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="mt-3 rounded-xl border border-line bg-[#fafaf7] p-3 text-xs">
                        <p className="text-[11px] text-muted">
                          Cash: <span className="num font-semibold">{formatUsd(player.cashUsd)}</span>
                        </p>
                        {player.positions.length === 0 ? (
                          <p className="mt-1 text-[11px] text-muted">100% paper cash at cut.</p>
                        ) : (
                          <ul className="mt-2 space-y-1.5">
                            {player.positions.map((pos) => (
                              <li
                                key={pos.mint}
                                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-white px-3 py-2"
                              >
                                <div>
                                  <span className="num font-semibold">
                                    {formatUnits(pos.units)} {room.token.symbol}
                                  </span>
                                  <span className="block text-[10px] text-muted">
                                    Mid {formatUsd(pos.midValueUsd)} → Exit{" "}
                                    {formatUsd(pos.exitValueUsd)} (
                                    {formatPctUnsigned(pos.exitSlippagePct, 2)} impact)
                                  </span>
                                </div>
                                <span
                                  className={`num font-semibold ${
                                    pos.unrealizedPnlUsd >= 0 ? "text-accent" : "text-danger"
                                  }`}
                                >
                                  {formatUsd(pos.unrealizedPnlUsd)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card p-5 text-xs leading-relaxed text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-ink">
            {room.mode === "live" ? "Live session: " : "Scenario window: "}
            {formatDateTime(gameOver.scenario.window.start)} →{" "}
            {formatDateTime(gameOver.scenario.window.end)}
          </p>
          <Attribution />
        </div>
        <p className="mt-1">{gameOver.scenario.disclosure}</p>
        <p className="mt-1">Paper money only. No real funds were at risk.</p>
      </section>
    </div>
  );
}
