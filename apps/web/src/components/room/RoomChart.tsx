"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Attribution } from "@/components/Attribution";
import { formatDateTime, formatPct, formatPrice, formatUsdCompact } from "@/lib/format";
import type { RoomFillEntry, RoomMarkPoint } from "@/lib/room-state";

interface RoomChartProps {
  symbol: string;
  marks: RoomMarkPoint[];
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
  symbol,
  marks,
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

  const activePoint =
    hoverIndex !== null ? marks[hoverIndex] : marks[marks.length - 1];
  const changePct =
    geometry.first > 0 ? ((geometry.last - geometry.first) / geometry.first) * 100 : null;
  const rising = (changePct ?? 0) >= 0;
  const stroke = rising ? "#1b5b47" : "#a0322b";

  const indexByRound = useMemo(() => {
    const map = new Map<number, number>();
    marks.forEach((point, index) => map.set(point.round, index));
    return map;
  }, [marks]);

  return (
    <section className="card p-5" aria-label="Live replay price chart">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="label">Observed replay marks</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="num text-xl font-bold">
              {activePoint ? formatPrice(activePoint.priceUsd) : "Waiting for round 1"}
            </span>
            {changePct !== null && (
              <span
                className={`num rounded-full px-2 py-0.5 text-[11px] font-bold ${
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
              </span>
            )}
          </div>
        </div>
        <Attribution />
      </div>

      {marks.length === 0 ? (
        <div className="mt-4 flex min-h-48 items-center justify-center rounded-xl border border-dashed border-line bg-[#fafaf7] text-xs text-muted">
          No marks observed yet.
        </div>
      ) : (
        <div
          ref={wrapperRef}
          className="relative mt-4 touch-none select-none"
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
            aria-label={`${symbol} replay marks observed across ${marks.length} rounds`}
          >
            <defs>
              <linearGradient id={`room-area-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.16" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((fraction) => (
              <line
                key={fraction}
                x1={0}
                x2={WIDTH}
                y1={TOP + (BOTTOM - TOP) * fraction}
                y2={TOP + (BOTTOM - TOP) * fraction}
                stroke="#e7e7e1"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}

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
                  stroke="#a0322b"
                  strokeOpacity={0.3}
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
                  fill={entry.fill.side === "buy" ? "#1b5b47" : "#a0322b"}
                  stroke="#ffffff"
                  strokeWidth={1.5}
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
                  stroke="#8b8f88"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={geometry.x(hoverIndex)}
                  cy={geometry.y((marks[hoverIndex] as RoomMarkPoint).priceUsd)}
                  r={4}
                  fill={stroke}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>

          <div className="pointer-events-none absolute right-0 top-0 text-[10px] text-muted">
            <span className="num">{formatPrice(geometry.max)}</span>
          </div>
          <div className="pointer-events-none absolute bottom-7 right-0 text-[10px] text-muted">
            <span className="num">{formatPrice(geometry.min)}</span>
          </div>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[10px] text-muted">
        <span>
          Only rounds played so far are shown. Dashed red lines mark cuts; dots mark your fills.
        </span>
        <span className="num">
          Liquidity snapshot {formatUsdCompact(liquidityUsd)} (fetched{" "}
          {formatDateTime(liquidityFetchedAt)})
        </span>
      </div>
    </section>
  );
}
