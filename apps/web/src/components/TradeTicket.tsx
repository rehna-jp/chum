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
      <dd className={`num text-right text-xs ${emphasis ? "text-sm font-bold" : "font-medium"}`}>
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
    // Re-price at confirmation with the same inputs; the engine is deterministic
    // apart from the timestamp, which is the fill's own.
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
      <section className="card overflow-hidden" aria-label="Fill receipt">
        <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <p className="label">Fill receipt</p>
            <h2 className="mt-0.5 text-lg font-bold tracking-tight">
              {fill.side === "buy" ? "Bought" : "Sold"} {symbol}
            </h2>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent">
            PAPER FILL
          </span>
        </div>

        <div className="px-5 py-4">
          <dl className="divide-y divide-line/70">
            <Field label="Token" value={`${symbol}`} hint={mint.slice(0, 4) + "…" + mint.slice(-4)} />
            <Field label="Units" value={formatUnits(fill.units)} />
            <Field label="Notional at mid" value={formatUsd(fill.sizeUsd)} />
            <Field label="Mid price" value={formatPrice(fill.midPrice)} />
            <Field label="Effective price" value={formatPrice(fill.effectivePrice)} emphasis />
            <Field
              label="Price impact"
              value={`${formatPctUnsigned(fill.slippagePct, 2)}`}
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
              hint={`${MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}% of liquidity`}
            />
            <Field
              label="Liquidity share"
              value={formatPctUnsigned(fill.liquiditySharePct, 4)}
            />
            <Field label="Price source" value={sourceLabel(fill.source)} />
            <Field label="Filled at" value={formatDateTime(fill.timestamp)} />
          </dl>

          <div className="mt-4 rounded-xl border border-line bg-[#fafaf7] px-3.5 py-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Paper money only. Priced by the same fill engine the game server uses, against the
              pool snapshot fetched {formatDateTime(liquidityFetchedAt)}. This practice screen does
              not place an order in a live room yet.
            </p>
            <div className="mt-2">
              <Attribution />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <button type="button" className="btn-ghost" onClick={() => setReceipt(null)}>
            New ticket
          </button>
          <span className="text-[10px] text-muted">Receipt {fill.timestamp}</span>
        </div>
      </section>
    );
  }

  return (
    <section className="card overflow-hidden" aria-label="Trade ticket">
      <div className="border-b border-line px-5 py-4">
        <div className="flex items-center justify-between gap-2">
          <p className="label">Trade ticket</p>
          <span className="text-[10px] font-semibold text-muted">PREVIEW</span>
        </div>
        <h2 className="mt-0.5 text-lg font-bold tracking-tight">{symbol} / USD</h2>
      </div>

      <div className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-[#fafaf7] p-1" role="group" aria-label="Side">
          {(["buy", "sell"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={side === entry}
              onClick={() => setSide(entry)}
              className={`rounded-lg px-3 py-2 text-sm font-bold capitalize transition-colors ${
                side === entry
                  ? entry === "buy"
                    ? "bg-accent text-white"
                    : "bg-danger text-white"
                  : "text-muted hover:text-ink"
              }`}
            >
              {entry}
            </button>
          ))}
        </div>

        <div>
          <label htmlFor="trade-size" className="label">
            Size (paper USD)
          </label>
          <div className="mt-1.5 flex items-center rounded-xl border border-line bg-white px-3 focus-within:border-accent">
            <span className="text-sm text-muted">$</span>
            <input
              id="trade-size"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="num w-full bg-transparent px-2 py-2.5 text-right text-lg font-semibold outline-none"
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
                className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-[#c9c9c4] hover:text-ink"
              >
                ${preset.toLocaleString("en-US")}
              </button>
            ))}
            {capUsd !== null && (
              <button
                type="button"
                onClick={() => setAmount(capUsd.toFixed(2))}
                className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-[#c9c9c4] hover:text-ink"
              >
                Cap
              </button>
            )}
          </div>
          <p id="trade-size-help" className="mt-2 text-[10px] leading-relaxed text-muted">
            A single trade is capped at {MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}% of pool liquidity.
            Sells use the same cap.
          </p>
        </div>

        <div className="rounded-xl border border-line bg-[#fafaf7] px-3.5 py-3">
          <div className="mb-1.5 flex items-center justify-between">
            <p className="label">Fill preview</p>
            <span className="text-[10px] text-muted">before you confirm</span>
          </div>

          {!canPrice && (
            <p className="rounded-lg bg-warn-soft px-3 py-2.5 text-xs leading-relaxed text-warn">
              {midPrice === null
                ? "No usable mid price for this token, so the fill engine will not quote a trade."
                : "No usable pool liquidity, so the fill engine will not quote a trade. Missing liquidity is never treated as zero or infinite."}
            </p>
          )}

          {canPrice && trimmedAmount === "" && (
            <p className="rounded-lg border border-dashed border-line bg-white px-3 py-2.5 text-xs leading-relaxed text-muted">
              Enter a paper USD amount above $0 to preview mid, effective price, slippage and fee.
            </p>
          )}

          {preview && !preview.ok && (
            <div className="rounded-lg bg-danger-soft px-3 py-2.5 text-xs leading-relaxed text-danger">
              <p className="font-semibold">Order refused: {preview.rejection.code.replaceAll("_", " ")}</p>
              <p className="mt-0.5">{preview.rejection.message}</p>
              {preview.rejection.limitUsd !== undefined && (
                <p className="mt-1 text-[11px]">
                  Largest allowed trade: {formatUsd(preview.rejection.limitUsd)}
                </p>
              )}
            </div>
          )}

          {preview?.ok && (
            <dl className="divide-y divide-line/70">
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
              <Field
                label="Position cap"
                value={formatUsdCompact(preview.receipt.positionCapUsd)}
                hint={`${MAX_POSITION_FRACTION_OF_LIQUIDITY * 100}%`}
              />
              <Field label="Units" value={formatUnits(preview.receipt.units)} />
              <Field
                label={side === "buy" ? "You pay" : "You receive"}
                value={formatUsd(preview.receipt.totalUsd)}
                emphasis
              />
              <Field
                label="Liquidity share"
                value={formatPctUnsigned(preview.receipt.liquiditySharePct, 4)}
              />
            </dl>
          )}

          <p className="mt-2 text-[10px] leading-relaxed text-muted">
            Mid from {priceLabel}, fetched {formatDateTime(priceFetchedAt)}. Slippage is price impact
            before fees. Constant-product approximation (R = liquidity / 2), not a route simulation.
          </p>
        </div>

        <button
          type="button"
          className={side === "buy" ? "btn-primary w-full" : "btn w-full bg-danger text-white hover:bg-[#86271f] disabled:bg-[#c9c9c4]"}
          disabled={!preview?.ok}
          onClick={confirm}
        >
          {side === "buy" ? "Confirm paper buy" : "Confirm paper sell"}
        </button>

        <p className="text-center text-[10px] leading-relaxed text-muted">
          Paper money only. No order is sent to a room from this screen.
        </p>

        <div className="border-t border-line pt-3">
          <p className="text-[10px] leading-relaxed text-muted">{liquidityNote}</p>
          <p className="mt-1.5 text-[10px] text-muted">
            Liquidity source: {liquiditySource} · fetched {formatDateTime(liquidityFetchedAt)}
          </p>
          <div className="mt-2">
            <Attribution />
          </div>
        </div>
      </div>
    </section>
  );
}
