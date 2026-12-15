"use client";

import { useEffect, useState } from "react";
import type { PortfolioMark } from "@chum/core";
import type { PublicRoomState } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import { formatDateTime, formatPct, formatPrice, formatUsd, formatUsdCompact } from "@/lib/format";

interface RoundCountdownProps {
  room: PublicRoomState;
  portfolio: PortfolioMark | null;
  clockOffsetMs: number;
}

export function RoundCountdown({ room, portfolio, clockOffsetMs }: RoundCountdownProps) {
  const round = room.round;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => window.clearInterval(timer);
  }, []);

  if (!round) return null;

  const endsAtMs = Date.parse(round.roundEndsAt);
  const remainingMs = Number.isNaN(endsAtMs)
    ? 0
    : Math.max(0, endsAtMs - (nowMs + clockOffsetMs));
  const remainingSec = remainingMs / 1000;
  const countdownFraction = Math.min(1, Math.max(0, remainingMs / Math.max(1, room.tickMs)));
  const isCutThisRound = round.nextCutRound === round.round;
  const urgent = remainingMs <= 1_500 || isCutThisRound;

  const ageMin = Math.round(round.mark.markAgeMs / 60_000);
  const twap = round.mark.twap;
  const isLive = room.mode === "live";
  const liveUnavailable = isLive && (round.mark.priceUsd === null || twap?.available === false);
  const aliveCount = room.players.filter((player) => player.alive).length;
  const yourEquity = portfolio?.equityUsd ?? room.you?.cashUsd ?? room.startingBankrollUsd;
  const yourPnlPct = portfolio?.pnlPct ?? 0;

  return (
    <section className="card overflow-hidden" aria-label="Arena status bar and mark">
      {/* Top Guided Context Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 text-muted">
          <span className="font-bold text-cyan">
            {room.you?.alive === false ? "SPECTATING" : "YOUR OBJECTIVE"}
          </span>
          <span>
            {room.you?.alive === false
              ? "Your book is frozen at your elimination mark. Watch remaining survivors battle to the finish."
              : isCutThisRound
                ? `Cut settles when this timer hits 0s — lowest ${room.cutCount} exit-value portfolio(s) eliminated!`
                : round.nextCutRound !== null
                  ? `Trade ${room.token.symbol} using the ticket on the right. Next cut in ${round.nextCutRound - round.round} round(s) (Round ${round.nextCutRound}).`
                  : `Final stretch — ${aliveCount} survivors competing for top ${room.maxWinners}.`}
          </span>
        </div>
        <Attribution />
      </div>

      {/* Main Telemetry HUD */}
      <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_220px] lg:items-center">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num rounded-md bg-cyan px-2.5 py-1 text-[11px] font-bold text-[#05080d]">
              ROUND {round.round} / {round.totalRounds}
            </span>
            <span className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted">
              {aliveCount}/{room.players.length} alive
            </span>
            {isLive && (
              <span
                className={`rounded-md border px-2.5 py-1 text-[11px] font-bold ${
                  !liveUnavailable
                    ? "border-accent/30 bg-accent-soft text-accent"
                    : twap?.reason === "warming_up" || twap?.reason === "no_samples"
                      ? "border-warn/30 bg-warn-soft text-warn"
                      : "border-danger/30 bg-danger-soft text-danger"
                }`}
              >
                {!liveUnavailable
                  ? `Live TWAP · ${twap?.sampleCount ?? 0} obs`
                  : twap?.reason === "warming_up" || twap?.reason === "no_samples"
                    ? `TWAP warming up (${twap.sampleCount}/${twap.minSamples})`
                    : "Live mark unavailable"}
              </span>
            )}
            {round.nextCutRound !== null && (
              <span
                className={`rounded-md border px-2.5 py-1 text-[11px] font-bold ${
                  isCutThisRound
                    ? "border-danger/40 bg-danger-soft text-danger"
                    : "border-line bg-surface text-muted"
                }`}
              >
                {isCutThisRound
                  ? "CUT THIS ROUND"
                  : `Next cut · Round ${round.nextCutRound}`}
              </span>
            )}
            {round.mark.holding && (
              <span className="rounded-md border border-warn/30 bg-warn-soft px-2.5 py-1 text-[11px] font-semibold text-warn">
                Gap held · last swap {ageMin}m ago
              </span>
            )}
            {round.mark.storm.active && (
              <span className="rounded-md border border-danger/40 bg-danger-soft px-2.5 py-1 text-[11px] font-bold text-danger">
                Storm · {round.mark.storm.liquidityMultiplier.toFixed(2)}× depth ·{" "}
                {round.mark.storm.roundsRemaining}r left
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="panel-inset px-3 py-2">
              <p className="label">{room.token.symbol} {isLive ? "TWAP mark" : "mark"}</p>
              <p
                className={`num mt-0.5 text-lg font-bold ${
                  round.mark.priceUsd === null ? "text-danger" : "text-ink"
                }`}
              >
                {round.mark.priceUsd === null ? "Unavailable" : formatPrice(round.mark.priceUsd)}
              </p>
            </div>

            <div className="panel-inset px-3 py-2">
              <p className="label">{isLive ? "Window min depth" : "Pool depth"}</p>
              <p
                className={`num mt-0.5 text-lg font-bold ${
                  round.mark.priceUsd === null
                    ? "text-danger"
                    : round.mark.storm.active
                      ? "text-danger"
                      : "text-ink"
                }`}
              >
                {round.mark.priceUsd === null
                  ? "Unavailable"
                  : formatUsdCompact(round.mark.liquidityUsd)}
              </p>
            </div>

            <div className="panel-inset px-3 py-2">
              <p className="label">{isLive ? "Last poll" : "Scenario clock"}</p>
              <p className="num mt-0.5 truncate text-xs font-semibold text-ink">
                {formatDateTime(round.scenarioTime)}
              </p>
              {!isLive && (
                <p className="num text-[10px] text-subtle">
                  {round.mark.realizedVolatilityPct === null
                    ? "Vol warming up"
                    : `24h vol ${round.mark.realizedVolatilityPct.toFixed(1)}%`}
                </p>
              )}
            </div>

            <div className="panel-inset px-3 py-2">
              <p className="label">Your exit equity</p>
              <p className="num mt-0.5 text-lg font-bold text-ink">{formatUsd(yourEquity)}</p>
              <p
                className={`num text-[10px] font-bold ${
                  yourPnlPct > 0 ? "text-accent" : yourPnlPct < 0 ? "text-danger" : "text-muted"
                }`}
              >
                {formatPct(yourPnlPct)} vs start
              </p>
            </div>
          </div>

          {liveUnavailable && (
            <p
              className={`rounded-lg border px-3.5 py-2 text-[11px] leading-relaxed ${
                twap?.reason === "warming_up" || twap?.reason === "no_samples"
                  ? "border-warn/30 bg-warn-soft text-warn"
                  : "border-danger/30 bg-danger-soft text-danger"
              }`}
              role="status"
            >
              <span className="font-bold">
                {twap?.reason === "warming_up" || twap?.reason === "no_samples"
                  ? "Warming up live TWAP. "
                  : "Live price data unavailable. "}
              </span>
              {twap?.message ?? "No usable CoinGecko live price mark is available."} No stale
              price is carried forward and trading is paused until fresh observations arrive; Replay
              mode remains available offline.
            </p>
          )}

          {round.mark.storm.active && (
            <p className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2 text-[11px] leading-relaxed text-danger">
              <span className="font-bold">Volatility storm active.</span> Triggered at{" "}
              <span className="num font-bold">
                {(round.mark.storm.triggeredByVolatilityPct ?? 0).toFixed(1)}%
              </span>{" "}
              24h realized volatility from CoinGecko OHLCV. Effective liquidity is{" "}
              <span className="num font-bold">
                {round.mark.storm.liquidityMultiplier.toFixed(2)}×
              </span>{" "}
              base ({formatUsdCompact(round.mark.baseLiquidityUsd)}) for{" "}
              {round.mark.storm.roundsRemaining} more round
              {round.mark.storm.roundsRemaining === 1 ? "" : "s"}; traded prices are unchanged.
            </p>
          )}

          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-cyan transition-[width] duration-300"
                style={{ width: `${Math.round(round.progress * 100)}%` }}
              />
            </div>
            <span className="num text-[10px] text-muted">
              {Math.round(round.progress * 100)}% of {isLive ? "live match" : "24h window"}
            </span>
          </div>
        </div>

        {/* Countdown Clock Box */}
        <div className="panel-inset flex items-center justify-between gap-4 px-4 py-3.5 lg:flex-col lg:items-end lg:gap-1.5">
          <span className="label">Round ends in</span>
          <p
            className={`num text-3xl font-bold tracking-tight ${
              urgent ? "text-danger" : "text-ink"
            }`}
          >
            {remainingSec.toFixed(1)}s
          </p>
          <div className="hidden h-1.5 w-full overflow-hidden rounded-full bg-card lg:block">
            <div
              className={`h-full transition-[width] duration-100 ${
                urgent ? "bg-danger" : "bg-cyan"
              }`}
              style={{ width: `${Math.round(countdownFraction * 100)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="border-t border-line bg-surface/60 px-4 py-2 text-[10px] text-subtle">
        {room.scenario.disclosure}
      </div>
    </section>
  );
}
