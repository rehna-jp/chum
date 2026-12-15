"use client";

import { useId, useMemo, useRef, useState } from "react";
import { formatDateTime } from "@/lib/format";

interface PriceChartProps {
  /** Raw Coingecko rows: [timestamp, open, high, low, close, volume]. */
  candles: number[][];
  timeframe: "minute" | "hour";
  symbol: string;
  error: string | null;
}

const WIDTH = 1000;
const HEIGHT = 320;
const TOP = 18;
const PRICE_BOTTOM = HEIGHT - 54;
const VOLUME_BOTTOM = HEIGHT - 14;
const VOLUME_MAX_HEIGHT = 28;

function fmtPrice(value: number): string {
  if (value >= 1) return `$${value.toFixed(4)}`;
  if (value >= 0.01) return `$${value.toFixed(6)}`;
  if (value >= 0.0001) return `$${value.toFixed(8)}`;
  return `$${value.toPrecision(6)}`;
}

function fmtTick(seconds: number, timeframe: "minute" | "hour"): string {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  const day = date.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
  });
  const time = date.toLocaleTimeString("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return timeframe === "minute" ? `${day} ${time}` : `${day} ${time}`;
}

export function PriceChart({ candles, timeframe, symbol, error }: PriceChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const geometry = useMemo(() => {
    const count = candles.length;
    if (count === 0) {
      return {
        count: 0,
        closes: [] as number[],
        volumes: [] as number[],
        min: 0,
        max: 0,
        maxVolume: 1,
        x: () => WIDTH / 2,
        y: () => PRICE_BOTTOM,
        line: "",
        area: "",
        first: 0,
        last: 0,
      };
    }
    const closes = candles.map((row) => row[4] ?? 0);
    const volumes = candles.map((row) => row[5] ?? 0);
    const rawMin = Math.min(...closes);
    const rawMax = Math.max(...closes);
    const span = rawMax - rawMin || Math.abs(rawMax) * 0.02 || 1;
    const min = rawMin - span * 0.06;
    const max = rawMax + span * 0.06;
    const maxVolume = Math.max(...volumes, 0) || 1;

    const x = (index: number) => (count <= 1 ? WIDTH / 2 : (index / (count - 1)) * WIDTH);
    const y = (value: number) => TOP + (1 - (value - min) / (max - min)) * (PRICE_BOTTOM - TOP);

    let line = "";
    for (let index = 0; index < count; index += 1) {
      line += `${index === 0 ? "M" : "L"}${x(index).toFixed(2)},${y(closes[index] as number).toFixed(2)}`;
    }
    const area =
      count > 1
        ? `${line}L${WIDTH},${PRICE_BOTTOM}L0,${PRICE_BOTTOM}Z`
        : "";

    return { count, closes, volumes, min, max, maxVolume, x, y, line, area, first: closes[0] ?? 0, last: closes[count - 1] ?? 0 };
  }, [candles]);

  const selected = hover !== null ? candles[hover] : candles[candles.length - 1];
  const selectedClose = selected?.[4] ?? null;
  const selectedTime = selected?.[0] ?? null;
  const changePct =
    geometry.first > 0 ? ((geometry.last - geometry.first) / geometry.first) * 100 : null;
  const rising = (changePct ?? 0) >= 0;
  const stroke = rising ? "#1b5b47" : "#a0322b";

  if (error || candles.length === 0) {
    return (
      <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-[#fafaf7] px-6 py-10 text-center">
        <p className="text-sm font-semibold">Chart unavailable</p>
        <p className="max-w-md text-xs leading-relaxed text-muted">
          {error ?? "No candles were returned for this pool. The page will not draw a substitute price."}
        </p>
      </div>
    );
  }

  const tickIndexes =
    geometry.count <= 1
      ? [0]
      : geometry.count === 2
        ? [0, 1]
        : [0, Math.floor((geometry.count - 1) / 2), geometry.count - 1];

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="num text-lg font-semibold">
            {selectedClose === null ? "unavailable" : fmtPrice(selectedClose)}
          </span>
          <span className="text-[11px] text-muted">
            {hover !== null ? "hovered close" : "last close"}
          </span>
        </div>
        <span className="num text-[11px] text-muted">
          {selectedTime === null ? "—" : formatDateTime(new Date(selectedTime * 1000).toISOString())}
        </span>
      </div>

      <div
        ref={wrapper}
        className="relative touch-none select-none"
        onPointerMove={(event) => {
          const rect = wrapper.current?.getBoundingClientRect();
          if (!rect || rect.width === 0) return;
          const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
          setHover(Math.round(fraction * (geometry.count - 1)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="h-64 w-full sm:h-72"
          role="img"
          aria-label={`${symbol} price chart, ${candles.length} ${timeframe} candles. Window change ${changePct?.toFixed(2) ?? "unavailable"} percent.`}
        >
          <defs>
            <linearGradient id={`area-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
              <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75].map((fraction) => (
            <line
              key={fraction}
              x1={0}
              x2={WIDTH}
              y1={TOP + (PRICE_BOTTOM - TOP) * fraction}
              y2={TOP + (PRICE_BOTTOM - TOP) * fraction}
              stroke="#e7e7e1"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {geometry.area && <path d={geometry.area} fill={`url(#area-${gradientId})`} />}

          {geometry.volumes.map((volume, index) => {
            const height = Math.max(1, (volume / geometry.maxVolume) * VOLUME_MAX_HEIGHT);
            return (
              <rect
                key={index}
                x={geometry.x(index)}
                y={VOLUME_BOTTOM - height}
                width={Math.max(0.8, WIDTH / Math.max(geometry.count, 1) - 0.4)}
                height={height}
                fill="#c9cdc7"
                opacity={0.55}
              />
            );
          })}

          <path
            d={geometry.line}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {geometry.count === 1 && (
            <circle cx={WIDTH / 2} cy={geometry.y(geometry.last)} r={4} fill={stroke} />
          )}

          {hover !== null && (
            <>
              <line
                x1={geometry.x(hover)}
                x2={geometry.x(hover)}
                y1={TOP}
                y2={PRICE_BOTTOM}
                stroke="#8b8f88"
                strokeWidth={1}
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={geometry.x(hover)}
                cy={geometry.y(geometry.closes[hover] ?? geometry.last)}
                r={4}
                fill={stroke}
                stroke="#ffffff"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>

        <div className="pointer-events-none absolute right-0 top-0 flex flex-col items-end gap-0.5 text-[10px] text-muted">
          <span className="num">{fmtPrice(geometry.max)}</span>
        </div>
        <div className="pointer-events-none absolute bottom-[62px] right-0 text-[10px] text-muted">
          <span className="num">{fmtPrice(geometry.min)}</span>
        </div>
      </div>

      <div className="mt-2 flex justify-between text-[10px] text-muted">
        {tickIndexes.map((index, position) => {
          const row = candles[index];
          return (
            <span key={position} className="num">
              {row ? fmtTick(row[0] ?? 0, timeframe) : "—"}
            </span>
          );
        })}
      </div>
      <p className="mt-1 text-[10px] text-muted">
        Volume bars below the price line. Hover or tap the chart to inspect a candle close.
      </p>
    </div>
  );
}
