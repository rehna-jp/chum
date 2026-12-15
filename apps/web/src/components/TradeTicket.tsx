"use client";

import { useMemo, useState } from "react";
import {
  DEFAULT_FEE_RATE,
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
  priceFill,
  type FillReceipt,
  type TradeSide,
} from "@chum/core";
import {
  formatDateTime,
  formatPctUnsigned,
  formatPrice,
  formatUnits,
  formatUsd,
  formatUsdCompact,
} from "@/lib/format";
import { Attribution } from "./Attribution";

interface TradeTicketProps {
  mint: string;
  symbol: string;
  mode: "market" | "replay";
  midPrice: number | null;
  liquidityUsd: number | null;
  priceLabel: string;
  priceFetchedAt: string | null;
  liquiditySource: string;
  liquidityFetchedAt: string | null;
  liquidityNote: string;
}

const PRESETS = [100, 1_000, 5_000];

function sourceLabel(source: string): string {
  if (source === "coingecko:replay") return "CoinGecko replay candle";
  if (source === "coingecko:snapshot") return "CoinGecko pool snapshot";
  return source;
}

function Field({
  label,
  value,
  hint,
  emphasis = false,
}: {
  label: string;
  value: string;
  hint?: string;
  emphasis?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={`num text-right text-xs ${
          emphasis ? "text-sm font-bold text-ink" : "font-medium text-ink"
        }`}
      >
        {value}
        {hint && <span className="ml-1 font-sans text-[10px] font-normal text-muted">{hint}</span>}
      </dd>
    </div>
  );
}

export function TradeTicket({
  mint,
  symbol,
  mode,
  midPrice,
  liquidityUsd,
  priceLabel,
  priceFetchedAt,
  liquiditySource,
  liquidityFetchedAt,
  liquidityNote,
}: TradeTicketProps) {
  const [side, setSide] = useState<TradeSide>("buy");
  const [amount, setAmount] = useState("1000");
  const [receipt, setReceipt] = useState<{ receipt: FillReceipt; confirmedAt: string } | null>(null);

  const trimmedAmount = amount.trim();
  const sizeUsd = trimmedAmount === "" ? Number.NaN : Number(trimmedAmount.replace(/,/g, ""));
  const source = mode === "replay" ? "coingecko:replay" : "coingecko:snapshot";
  const canPrice = midPrice !== null && liquidityUsd !== null;

  const preview = useMemo(() => {
    if (!canPrice || trimmedAmount === "") return null;
    return priceFill({
      side,
      sizeUsd,
      midPrice: midPrice as number,
      liquidityUsd: liquidityUsd as number,
      feeRate: DEFAULT_FEE_RATE,
      source,
      timestamp: priceFetchedAt ?? undefined,
    });
  }, [canPrice, trimmedAmount, side, sizeUsd, midPrice, liquidityUsd, source, priceFetchedAt]);

  const capUsd = liquidityUsd === null ? null : liquidityUsd * MAX_POSITION_FRACTION_OF_LIQUIDITY;

  function confirm(): void {
    if (!preview?.ok || midPrice === null || liquidityUsd === null) return;
    const filled = priceFill({
      side,
      sizeUsd,
      midPrice,
      liquidityUsd,
      feeRate: DEFAULT_FEE_RATE,
      source,
      timestamp: new Date().toISOString(),
    });
    if (filled.ok) setReceipt({ receipt: filled.receipt, confirmedAt: filled.receipt.timestamp });
  }

  if (receipt) {
    const fill = receipt.receipt;
    return (
      <section className="card overflow-hidden border-accent/40" aria-label="Simulated fill receipt">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-accent-soft/50 px-5 py-3.5">
          <div>
            <p className="label text-accent">Simulated fill receipt</p>
            <h2 className="mt-0.5 text-base font-bold tracking-tight text-ink">
              {fill.side === "buy" ? "Bought" : "Sold"} {symbol}
            </h2>
          </div>
          <span className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-bold uppercase text-[#05080d]">
            Paper fill
          </span>
        </div>

        <div className="px-5 py-4">
          <dl className="divide-y divide-line">
            <Field label="Token" value={symbol} hint={`${mint.slice(0, 4)}…${mint.slice(-4)}`} />
            <Field label="Units" value={formatUnits(fill.units)} />
            <Field label="Notional at mid" value={formatUsd(fill.sizeUsd)} />
            <Field label="Mid price" value={formatPrice(fill.midPrice)} />
            <Field label="Effective price" value={formatPrice(fill.effectivePrice)} emphasis />
            <Field
              label="Price impact"
              value={formatPctUnsigned(fill.slippagePct, 2)}
              hint={`(${formatUsd(fill.slippageUsd)})`}
            />
            <Field
              label={`Fee (${(fill.feeRate * 100).toFixed(2)}%)`}
              value={formatUsd(fill.feeUsd)}
            />
            <Field
              label={fill.side === "buy" ? "You paid" : "You received"}
              value={formatUsd(fill.totalUsd)}
              emphasis
            />
            <Field label="Pool liquidity used" value={formatUsdCompact(fill.liquidityUsd)} />
            <Field
              label="Position cap"
              value={formatUsdCompact(fill.positionCapUsd)}
              hint={`${MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}% of depth`}
            />
            <Field label="Liquidity share" value={formatPctUnsigned(fill.liquiditySharePct, 4)} />
            <Field label="Price source" value={sourceLabel(fill.source)} />
            <Field label="Simulated at" value={formatDateTime(fill.timestamp)} />
          </dl>

          <div className="panel-inset mt-4 px-3.5 py-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Paper practice receipt using the pool snapshot fetched{" "}
              {formatDateTime(liquidityFetchedAt)}. To trade against opponents, open the Play Arena.
            </p>
            <div className="mt-2">
              <Attribution />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
          <button type="button" className="btn-ghost" onClick={() => setReceipt(null)}>
            Simulate another
          </button>
          <span className="num text-[10px] text-subtle">{formatDateTime(fill.timestamp)}</span>
        </div>
      </section>
    );
  }

  const capProgressPct =
    preview?.ok && capUsd && capUsd > 0
      ? Math.min(100, (preview.receipt.sizeUsd / capUsd) * 100)
      : 0;

  return (
    <section className="card overflow-hidden" aria-label="Slippage simulator trade ticket">
      <div className="border-b border-line bg-surface px-5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="label text-cyan">Slippage simulator</p>
          <span className="rounded border border-line-strong bg-card px-2 py-0.5 text-[10px] font-semibold uppercase text-muted">
            Practice only
          </span>
        </div>
        <h2 className="mt-0.5 text-base font-bold tracking-tight text-ink">{symbol} / USD</h2>
      </div>

      <div className="space-y-4 px-5 py-4">
        <div
          className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface p-1"
          role="group"
          aria-label="Side"
        >
          {(["buy", "sell"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={side === entry}
              onClick={() => setSide(entry)}
              className={`rounded-md px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors ${
                side === entry
                  ? entry === "buy"
                    ? "bg-accent text-[#05080d]"
                    : "bg-danger text-white"
                  : "text-muted hover:text-ink"
              }`}
            >
              {entry}
            </button>
          ))}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="trade-size" className="label">
              Order size (paper USD)
            </label>
            {capUsd !== null && (
              <span className="num text-[10px] text-muted">Cap {formatUsdCompact(capUsd)}</span>
            )}
          </div>
          <div className="mt-1.5 flex items-center rounded-lg border border-line-strong bg-surface px-3 focus-within:border-cyan">
            <span className="text-sm text-muted">$</span>
            <input
              id="trade-size"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="num w-full bg-transparent px-2 py-2.5 text-right text-lg font-semibold text-ink outline-none"
              placeholder="1000"
              aria-describedby="trade-size-help"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(String(preset))}
                className="rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-cyan/50 hover:text-ink"
              >
                ${preset.toLocaleString("en-US")}
              </button>
            ))}
            {capUsd !== null && (
              <button
                type="button"
                onClick={() => setAmount(capUsd.toFixed(2))}
                className="rounded-md border border-cyan/30 bg-cyan-soft px-2.5 py-1 text-[11px] font-semibold text-cyan transition-colors hover:bg-cyan/20"
              >
                Max 5% cap
              </button>
            )}
          </div>
          <p id="trade-size-help" className="mt-2 text-[10px] leading-relaxed text-subtle">
            Single trades are capped at {MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}% of pool depth so
            one swap cannot exceed 10% entry impact.
          </p>
        </div>

        <div className="panel-inset px-3.5 py-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="label">Execution preview</p>
            <span className="text-[10px] text-muted">before confirming</span>
          </div>

          {!canPrice && (
            <p className="rounded-lg border border-warn/30 bg-warn-soft px-3 py-2.5 text-xs leading-relaxed text-warn">
              {midPrice === null
                ? "No usable mid price for this token, so the fill engine will not quote a trade."
                : "No usable pool liquidity, so the fill engine will not quote a trade."}
            </p>
          )}

          {canPrice && trimmedAmount === "" && (
            <p className="rounded-lg border border-dashed border-line-strong bg-card px-3 py-2.5 text-xs leading-relaxed text-muted">
              Enter a paper USD amount above $0 to see slippage and fee impact.
            </p>
          )}

          {preview && !preview.ok && (
            <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs leading-relaxed text-danger">
              <p className="font-bold">Order refused: {preview.rejection.code.replaceAll("_", " ")}</p>
              <p className="mt-0.5">{preview.rejection.message}</p>
              {preview.rejection.limitUsd !== undefined && (
                <p className="num mt-1 text-[11px]">
                  Max allowed trade: {formatUsd(preview.rejection.limitUsd)}
                </p>
              )}
            </div>
          )}

          {preview?.ok && (
            <>
              <div className="mb-2.5 space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-muted">Size vs 5% pool cap</span>
                  <span
                    className={`num font-bold ${
                      preview.receipt.slippagePct >= 5
                        ? "text-danger"
                        : preview.receipt.slippagePct >= 1.5
                          ? "text-warn"
                          : "text-accent"
                    }`}
                  >
                    {formatPctUnsigned(preview.receipt.slippagePct, 2)} price impact
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-card">
                  <div
                    className={`h-full transition-all ${
                      preview.receipt.slippagePct >= 5
                        ? "bg-danger"
                        : preview.receipt.slippagePct >= 1.5
                          ? "bg-warn"
                          : "bg-accent"
                    }`}
                    style={{ width: `${Math.round(capProgressPct)}%` }}
                  />
                </div>
              </div>

              <dl className="divide-y divide-line">
                <Field label="Mid price" value={formatPrice(preview.receipt.midPrice)} />
                <Field
                  label="Effective price"
                  value={formatPrice(preview.receipt.effectivePrice)}
                  emphasis
                />
                <Field
                  label="Slippage"
                  value={formatPctUnsigned(preview.receipt.slippagePct, 2)}
                  hint={`(${formatUsd(preview.receipt.slippageUsd)})`}
                />
                <Field
                  label={`Fee (${(preview.receipt.feeRate * 100).toFixed(2)}%)`}
                  value={formatUsd(preview.receipt.feeUsd)}
                />
                <Field label="Pool liquidity" value={formatUsdCompact(preview.receipt.liquidityUsd)} />
                <Field label="Units" value={formatUnits(preview.receipt.units)} />
                <Field
                  label={side === "buy" ? "You pay" : "You receive"}
                  value={formatUsd(preview.receipt.totalUsd)}
                  emphasis
                />
              </dl>
            </>
          )}

          <p className="mt-2.5 text-[10px] leading-relaxed text-subtle">
            Mid from {priceLabel}, fetched {formatDateTime(priceFetchedAt)}. Constant-product AMM
            approximation (R = L / 2).
          </p>
        </div>

        <button
          type="button"
          className={
            side === "buy"
              ? "btn w-full bg-accent py-2.5 text-[#05080d] hover:bg-[#34d399]"
              : "btn w-full bg-danger py-2.5 text-white hover:bg-[#fb7185]"
          }
          disabled={!preview?.ok}
          onClick={confirm}
        >
          {side === "buy" ? "Simulate paper buy" : "Simulate paper sell"}
        </button>

        <div className="border-t border-line pt-3">
          <p className="text-[10px] leading-relaxed text-muted">{liquidityNote}</p>
          <p className="num mt-1 text-[10px] text-subtle">
            {liquiditySource} · fetched {formatDateTime(liquidityFetchedAt)}
          </p>
          <div className="mt-2">
            <Attribution />
          </div>
        </div>
      </div>
    </section>
  );
}
