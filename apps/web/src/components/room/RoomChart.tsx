"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { PublicPriceMark, RoomMode } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import { formatDateTime, formatPct, formatPrice, formatUsdCompact } from "@/lib/format";
import type { RoomFillEntry, RoomMarkPoint } from "@/lib/room-state";

interface RoomChartProps {
  mode?: RoomMode;
  symbol: string;
  marks: RoomMarkPoint[];
  currentMark?: PublicPriceMark | null;
  fills: RoomFillEntry[];
  cutRounds: number[];
  liquidityUsd: number;
  liquidityFetchedAt: string;
}

const WIDTH = 900;
const HEIGHT = 260;
const TOP = 18;
const BOTTOM = HEIGHT - 28;

export function RoomChart({
  mode = "replay",
  symbol,
  marks,
  currentMark = null,
  fills,
  cutRounds,
  liquidityUsd,
  liquidityFetchedAt,
}: RoomChartProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const geometry = useMemo(() => {
    const count = marks.length;
    if (count === 0) {
      return {
        count: 0,
        min: 0,
        max: 0,
        line: "",
        area: "",
        x: () => WIDTH / 2,
        y: () => BOTTOM,
        first: 0,
        last: 0,
      };
    }
    const prices = marks.map((point) => point.priceUsd);
    const rawMin = Math.min(...prices);
    const rawMax = Math.max(...prices);
    const span = rawMax - rawMin || Math.abs(rawMax) * 0.03 || 1;
    const min = rawMin - span * 0.08;
    const max = rawMax + span * 0.08;

    const x = (index: number) => (count <= 1 ? WIDTH / 2 : (index / (count - 1)) * WIDTH);
    const y = (value: number) => TOP + (1 - (value - min) / (max - min)) * (BOTTOM - TOP);

    let line = "";
    for (let index = 0; index < count; index += 1) {
      const point = marks[index] as RoomMarkPoint;
      line += `${index === 0 ? "M" : "L"}${x(index).toFixed(2)},${y(point.priceUsd).toFixed(2)}`;
    }
    const area = count > 1 ? `${line}L${WIDTH},${BOTTOM}L0,${BOTTOM}Z` : "";

    return {
      count,
      min,
      max,
      line,
      area,
      x,
      y,
      first: prices[0] ?? 0,
      last: prices[count - 1] ?? 0,
    };
  }, [marks]);

  const activePoint = hoverIndex !== null ? marks[hoverIndex] : marks[marks.length - 1];
  const changePct =
    geometry.first > 0 ? ((geometry.last - geometry.first) / geometry.first) * 100 : null;
  const rising = (changePct ?? 0) >= 0;
  const stroke = rising ? "#10b981" : "#f43f5e";

  const indexByRound = useMemo(() => {
    const map = new Map<number, number>();
    marks.forEach((point, index) => map.set(point.round, index));
    return map;
  }, [marks]);

  const stormBands = useMemo(() => {
    const bands: Array<{ startIndex: number; endIndex: number }> = [];
    let current: { startIndex: number; endIndex: number } | null = null;
    marks.forEach((point, index) => {
      if (point.storm.active) {
        if (current === null) {
          current = { startIndex: index, endIndex: index };
        } else {
          current.endIndex = index;
        }
      } else if (current !== null) {
        bands.push(current);
        current = null;
      }
    });
    if (current !== null) bands.push(current);
    return bands;
  }, [marks]);

  return (
    <section
      className="card p-4 sm:p-5"
      aria-label={mode === "live" ? "Live TWAP price chart" : "Replay price chart"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="label text-cyan">
            {mode === "live" ? "Observed live TWAP marks" : "Observed replay marks"}
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="num text-xl font-bold text-ink">
              {activePoint ? formatPrice(activePoint.priceUsd) : "Waiting for valid mark"}
            </span>
            {changePct !== null && (
              <span
                className={`num rounded px-2 py-0.5 text-[11px] font-bold ${
                  rising ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger"
                }`}
              >
                {formatPct(changePct)} since open
              </span>
            )}
            {activePoint && (
              <span className="num text-[11px] text-muted">
                Round {activePoint.round} · {formatDateTime(activePoint.scenarioTime)}
                {activePoint.holding ? " · gap held" : ""}
                {activePoint.realizedVolatilityPct !== null
                  ? ` · vol ${activePoint.realizedVolatilityPct.toFixed(1)}%`
                  : ""}
              </span>
            )}
            {activePoint?.storm.active && (
              <span className="rounded bg-danger-soft px-2 py-0.5 text-[10px] font-bold text-danger">
                Storm {activePoint.storm.liquidityMultiplier.toFixed(2)}× ·{" "}
                {(activePoint.storm.triggeredByVolatilityPct ?? 0).toFixed(1)}% 24h vol
              </span>
            )}
          </div>
        </div>
        <Attribution />
      </div>

      {currentMark && currentMark.priceUsd === null && (
        <div
          className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs ${
            currentMark.twap?.reason === "warming_up" || currentMark.twap?.reason === "no_samples"
              ? "border-warn/30 bg-warn-soft text-warn"
              : "border-danger/30 bg-danger-soft text-danger"
          }`}
        >
          {currentMark.twap?.message ?? "Current live mark unavailable; no synthetic point plotted."}
        </div>
      )}

      {marks.length === 0 ? (
        <div className="mt-4 flex min-h-48 items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface px-4 text-center text-xs text-muted">
          {currentMark?.twap && !currentMark.twap.available
            ? currentMark.twap.message ?? "Waiting for live CoinGecko TWAP observations."
            : "No marks observed yet."}
        </div>
      ) : (
        <div
          ref={wrapperRef}
          className="relative mt-3 touch-none select-none rounded-lg border border-line bg-paper/70 p-2"
          onPointerMove={(event) => {
            const rect = wrapperRef.current?.getBoundingClientRect();
            if (!rect || rect.width === 0) return;
            const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
            setHoverIndex(Math.round(fraction * (geometry.count - 1)));
          }}
          onPointerLeave={() => setHoverIndex(null)}
        >
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="h-52 w-full sm:h-60"
            role="img"
            aria-label={`${symbol} marks observed across ${marks.length} ticks`}
          >
            <defs>
              <linearGradient id={`room-area-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((fraction) => (
              <line
                key={fraction}
                x1={0}
                x2={WIDTH}
                y1={TOP + (BOTTOM - TOP) * fraction}
                y2={TOP + (BOTTOM - TOP) * fraction}
                stroke="#1d2636"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {stormBands.map((band) => {
              const startX = geometry.x(band.startIndex);
              const endX = geometry.x(band.endIndex);
              const single = band.startIndex === band.endIndex;
              return (
                <rect
                  key={`storm-${band.startIndex}-${band.endIndex}`}
                  x={single ? startX - 3 : startX}
                  y={TOP}
                  width={single ? 6 : Math.max(2, endX - startX)}
                  height={BOTTOM - TOP}
                  fill="#f43f5e"
                  fillOpacity={0.12}
                />
              );
            })}

            {cutRounds.map((cutRound) => {
              const index = indexByRound.get(cutRound);
              if (index === undefined) return null;
              return (
                <line
                  key={`cut-${cutRound}`}
                  x1={geometry.x(index)}
                  x2={geometry.x(index)}
                  y1={TOP}
                  y2={BOTTOM}
                  stroke="#f43f5e"
                  strokeOpacity={0.45}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {geometry.area && <path d={geometry.area} fill={`url(#room-area-${gradientId})`} />}

            {geometry.count > 1 && (
              <path
                d={geometry.line}
                fill="none"
                stroke={stroke}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {geometry.count === 1 && (
              <circle cx={WIDTH / 2} cy={geometry.y(geometry.last)} r={4} fill={stroke} />
            )}

            {fills.map((entry, idx) => {
              const index = indexByRound.get(entry.round);
              if (index === undefined) return null;
              const point = marks[index];
              if (!point) return null;
              return (
                <circle
                  key={`${entry.round}-${entry.fill.timestamp}-${idx}`}
                  cx={geometry.x(index)}
                  cy={geometry.y(point.priceUsd)}
                  r={4.5}
                  fill={entry.fill.side === "buy" ? "#10b981" : "#f43f5e"}
                  stroke="#07090d"
                  strokeWidth={1.75}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {hoverIndex !== null && marks[hoverIndex] && (
              <>
                <line
                  x1={geometry.x(hoverIndex)}
                  x2={geometry.x(hoverIndex)}
                  y1={TOP}
                  y2={BOTTOM}
                  stroke="#22d3ee"
                  strokeOpacity={0.6}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={geometry.x(hoverIndex)}
                  cy={geometry.y((marks[hoverIndex] as RoomMarkPoint).priceUsd)}
                  r={4}
                  fill={stroke}
                  stroke="#07090d"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>

          <div className="pointer-events-none absolute right-3 top-2 text-[10px] text-muted">
            <span className="num rounded bg-card/85 px-1.5 py-0.5">{formatPrice(geometry.max)}</span>
          </div>
          <div className="pointer-events-none absolute bottom-8 right-3 text-[10px] text-muted">
            <span className="num rounded bg-card/85 px-1.5 py-0.5">{formatPrice(geometry.min)}</span>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-[10px] text-subtle">
        <span>
          {mode === "live"
            ? "Only valid TWAP marks observed so far are plotted. Dashed lines = cuts; dots = your fills."
            : "Only rounds played so far are shown. Dashed lines = cuts; red bands = volatility storms; dots = your fills."}
        </span>
        <span className="num text-muted">
          {mode === "live"
            ? `TWAP min depth ${
                currentMark && currentMark.liquidityUsd > 0
                  ? formatUsdCompact(currentMark.liquidityUsd)
                  : "unavailable"
              } · basket ${formatUsdCompact(liquidityUsd)}`
            : `Liquidity snapshot ${formatUsdCompact(liquidityUsd)} (${formatDateTime(liquidityFetchedAt)})`}
        </span>
      </div>
    </section>
  );
}
