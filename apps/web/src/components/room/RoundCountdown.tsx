"use client";

import { useEffect, useState } from "react";
import type { PublicRoomState } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import { formatDateTime, formatPrice, formatUsdCompact } from "@/lib/format";

interface RoundCountdownProps {
  room: PublicRoomState;
  clockOffsetMs: number;
}

export function RoundCountdown({ room, clockOffsetMs }: RoundCountdownProps) {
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

  return (
    <section className="card overflow-hidden" aria-label="Round timer and market mark">
      <div className="grid gap-4 p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num rounded-full bg-ink px-2.5 py-1 text-[11px] font-bold text-white">
              ROUND {round.round} / {round.totalRounds}
            </span>
            {isLive && (
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  !liveUnavailable
                    ? "bg-accent-soft text-accent"
                    : twap?.reason === "warming_up" || twap?.reason === "no_samples"
                      ? "bg-warn-soft text-warn"
                      : "bg-danger-soft text-danger"
                }`}
              >
                {!liveUnavailable
                  ? `Live TWAP · ${twap?.sampleCount ?? 0} samples`
                  : twap?.reason === "warming_up" || twap?.reason === "no_samples"
                    ? `TWAP warming up · ${twap.sampleCount}/${twap.minSamples}`
                    : "Live mark unavailable"}
              </span>
            )}
            {round.nextCutRound !== null && (
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  isCutThisRound
                    ? "bg-danger-soft text-danger"
                    : "border border-line bg-[#fafaf7] text-muted"
                }`}
              >
                {isCutThisRound
                  ? "Cut settles at end of this round"
                  : `Next cut: round ${round.nextCutRound}`}
              </span>
            )}
            {round.mark.holding && (
              <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-semibold text-warn">
                Gap held · last swap {ageMin}m ago
              </span>
            )}
            {round.mark.storm.active && (
              <span className="rounded-full bg-danger-soft px-2.5 py-1 text-[11px] font-bold text-danger">
                Volatility storm · liquidity{" "}
                {round.mark.storm.liquidityMultiplier.toFixed(2)}× ·{" "}
                {round.mark.storm.roundsRemaining} round
                {round.mark.storm.roundsRemaining === 1 ? "" : "s"} left
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <div>
              <span className="label mr-2">
                {room.token.symbol} {isLive ? "TWAP mark" : "mark"}
              </span>
              <span
                className={`num text-2xl font-bold tracking-tight ${
                  round.mark.priceUsd === null ? "text-danger" : ""
                }`}
              >
                {round.mark.priceUsd === null ? "Unavailable" : formatPrice(round.mark.priceUsd)}
              </span>
            </div>
            <div className="text-xs text-muted">
              {isLive ? "Mark time: " : "Scenario time: "}
              <span className="num font-medium text-ink">
                {formatDateTime(round.scenarioTime)}
              </span>
            </div>
            <div className="text-xs text-muted">
              {round.mark.priceUsd === null ? (
                <>
                  Window min liquidity:{" "}
                  <span className="font-medium text-danger">unavailable</span>
                </>
              ) : round.mark.storm.active ? (
                <>
                  Effective liquidity:{" "}
                  <span className="num font-medium text-danger">
                    {formatUsdCompact(round.mark.liquidityUsd)}
                  </span>
                  <span className="text-muted">
                    {" "}
                    of {formatUsdCompact(round.mark.baseLiquidityUsd)} snapshot
                  </span>
                </>
              ) : (
                <>
                  {isLive ? "Window min liquidity: " : "Liquidity snapshot: "}
                  <span className="num font-medium text-ink">
                    {formatUsdCompact(round.mark.liquidityUsd)}
                  </span>
                </>
              )}
            </div>
            {!isLive && (
              <div className="text-xs text-muted">
                24h realized volatility:{" "}
                {round.mark.realizedVolatilityPct === null ? (
                  <span className="font-medium text-muted">warming up</span>
                ) : (
                  <span
                    className={`num font-medium ${
                      round.mark.storm.active ? "text-danger" : "text-ink"
                    }`}
                  >
                    {round.mark.realizedVolatilityPct.toFixed(1)}%
                  </span>
                )}
                {round.mark.volatilitySampleCount > 0 && (
                  <span className="text-muted">
                    {" "}
                    · {round.mark.volatilitySampleCount} Coingecko 1m returns
                  </span>
                )}
              </div>
            )}
          </div>

          {liveUnavailable && (
            <p
              className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                twap?.reason === "warming_up" || twap?.reason === "no_samples"
                  ? "border-warn/25 bg-warn-soft text-warn"
                  : "border-danger/25 bg-danger-soft text-danger"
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
            <p className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-[11px] leading-relaxed text-danger">
              <span className="font-bold">Volatility storm.</span> Triggered at{" "}
              <span className="num font-bold">
                {(round.mark.storm.triggeredByVolatilityPct ?? 0).toFixed(1)}%
              </span>{" "}
              24h realized volatility from Coingecko OHLCV. Effective liquidity is{" "}
              <span className="num font-bold">
                {round.mark.storm.liquidityMultiplier.toFixed(2)}×
              </span>{" "}
              the base snapshot for {round.mark.storm.roundsRemaining} more round
              {round.mark.storm.roundsRemaining === 1 ? "" : "s"}; the traded price is
              historical and unchanged.
            </p>
          )}

          <div className="flex items-center gap-3 pt-1">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${Math.round(round.progress * 100)}%` }}
              />
            </div>
            <span className="num text-[11px] text-muted">
              {Math.round(round.progress * 100)}% of {isLive ? "live game" : "24h window"}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-[#fafaf7] px-4 py-3 md:min-w-44 md:flex-col md:items-end md:gap-1">
          <div className="flex items-center gap-2">
            <span className="label">Round ends in</span>
          </div>
          <p
            className={`num text-3xl font-bold tracking-tight ${
              urgent ? "text-danger" : "text-ink"
            }`}
          >
            {remainingSec.toFixed(1)}s
          </p>
          <div className="hidden h-1.5 w-full overflow-hidden rounded-full bg-line md:block">
            <div
              className={`h-full transition-[width] duration-100 ${
                urgent ? "bg-danger" : "bg-ink"
              }`}
              style={{ width: `${Math.round(countdownFraction * 100)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-[#fafaf7] px-5 py-2 text-[11px] text-muted">
        <span>{room.scenario.disclosure}</span>
        <Attribution />
      </div>
    </section>
  );
}
