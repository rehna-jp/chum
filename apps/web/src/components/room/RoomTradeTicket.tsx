"use client";

import { useMemo, useState } from "react";
import {
  MAX_POSITION_FRACTION_OF_LIQUIDITY,
  priceFill,
  type PortfolioMark,
  type TradeSide,
} from "@chum/core";
import type { PublicPriceMark, PublicTokenSummary, RoomMode } from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatPrice,
  formatUnits,
  formatUsd,
  formatUsdCompact,
} from "@/lib/format";
import type { RoomFillEntry } from "@/lib/room-state";

interface RoomTradeTicketProps {
  mode?: RoomMode;
  token: PublicTokenSummary;
  mark: PublicPriceMark;
  round: number;
  feeRate: number;
  cashUsd: number;
  portfolio: PortfolioMark | null;
  alive: boolean;
  orderPending: boolean;
  orderError: { code: string; message: string } | null;
  lastReceipt: RoomFillEntry | null;
  fills: RoomFillEntry[];
  onPlaceOrder: (input: { mint: string; side: TradeSide; sizeUsd: number }) => void;
  onClearOrderError: () => void;
}

const PRESETS = [100, 500, 1_000, 2_500];

function maxAffordableBuyNotional(
  cashUsd: number,
  liquidityUsd: number,
  feeRate: number,
): number {
  const cap = liquidityUsd * MAX_POSITION_FRACTION_OF_LIQUIDITY;
  if (cashUsd <= 0 || liquidityUsd <= 0) return 0;
  const reserve = liquidityUsd / 2;
  const preFeeBudget = cashUsd / (1 + feeRate);
  const discriminant = reserve * reserve + 4 * reserve * preFeeBudget;
  const rawMax = (-reserve + Math.sqrt(discriminant)) / 2;
  const safe = Math.min(cap, Math.max(0, rawMax - 1e-6));
  return Math.floor(safe * 100) / 100;
}

function Row({
  label,
  value,
  hint,
  emphasis = false,
  tone = "text-ink",
}: {
  label: string;
  value: string;
  hint?: string;
  emphasis?: boolean;
  tone?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`num text-right text-xs ${emphasis ? "text-sm font-bold" : "font-medium"} ${tone}`}>
        {value}
        {hint && <span className="ml-1 font-sans text-[10px] font-normal text-muted">{hint}</span>}
      </dd>
    </div>
  );
}

export function RoomTradeTicket({
  mode = "replay",
  token,
  mark,
  round,
  feeRate,
  cashUsd,
  portfolio,
  alive,
  orderPending,
  orderError,
  lastReceipt,
  fills,
  onPlaceOrder,
  onClearOrderError,
}: RoomTradeTicketProps) {
  const [side, setSide] = useState<TradeSide>("buy");
  const [amount, setAmount] = useState("1000");
  const [showReceipt, setShowReceipt] = useState(false);

  const openPosition = portfolio?.positions.find((pos) => pos.mint === token.mint) ?? null;
  const markAvailable =
    mark.priceUsd !== null &&
    Number.isFinite(mark.priceUsd) &&
    mark.priceUsd > 0 &&
    mark.liquidityUsd > 0 &&
    mark.twap?.available !== false;
  const capUsd = markAvailable ? mark.liquidityUsd * MAX_POSITION_FRACTION_OF_LIQUIDITY : 0;

  const trimmed = amount.trim();
  const sizeUsd = trimmed === "" ? Number.NaN : Number(trimmed.replace(/,/g, ""));

  const preview = useMemo(() => {
    if (!markAvailable || mark.priceUsd === null || trimmed === "") return null;
    return priceFill({
      side,
      sizeUsd,
      midPrice: mark.priceUsd,
      liquidityUsd: mark.liquidityUsd,
      feeRate,
      source: mark.source,
      timestamp: mark.scenarioTime,
    });
  }, [
    markAvailable,
    trimmed,
    side,
    sizeUsd,
    mark.priceUsd,
    mark.liquidityUsd,
    feeRate,
    mark.source,
    mark.scenarioTime,
  ]);

  const balanceBlock = useMemo(() => {
    if (!preview?.ok) return null;
    if (side === "buy" && preview.receipt.totalUsd > cashUsd + 1e-9) {
      return `Needs ${formatUsd(preview.receipt.totalUsd)} including slippage & fee; only ${formatUsd(cashUsd)} cash available.`;
    }
    if (side === "sell") {
      if (!openPosition || openPosition.units <= 1e-9) {
        return `No open ${token.symbol} position to sell.`;
      }
      if (preview.receipt.units > openPosition.units + 1e-9) {
        return `Needs ${formatUnits(preview.receipt.units)} ${token.symbol}; you hold ${formatUnits(openPosition.units)}.`;
      }
    }
    return null;
  }, [preview, side, cashUsd, openPosition, token.symbol]);

  const canSubmit = alive && !orderPending && Boolean(preview?.ok) && balanceBlock === null;
  const capProgressPct =
    preview?.ok && capUsd > 0 ? Math.min(100, (preview.receipt.sizeUsd / capUsd) * 100) : 0;

  function submit(): void {
    if (!canSubmit || !preview?.ok) return;
    setShowReceipt(true);
    onPlaceOrder({ mint: token.mint, side, sizeUsd: preview.receipt.sizeUsd });
  }

  return (
    <div className="space-y-4">
      <section className="card overflow-hidden" aria-label="Room order execution">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3.5 sm:px-5">
          <div>
            <p className="label text-cyan">Order ticket · round {round}</p>
            <h2 className="mt-0.5 text-base font-bold tracking-tight text-ink">
              {token.symbol} / USD
            </h2>
          </div>
          <span
            className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              alive
                ? "border-accent/30 bg-accent-soft text-accent"
                : "border-danger/30 bg-danger-soft text-danger"
            }`}
          >
            {alive ? "Active seat" : "Spectator"}
          </span>
        </div>

        {!alive ? (
          <div className="p-4 sm:p-5">
            <div className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-xs leading-relaxed text-danger">
              You were eliminated and your book is frozen at your cut mark. Trading is locked for
              the rest of this match.
            </div>
          </div>
        ) : (
          <div className="space-y-4 px-4 py-4 sm:px-5">
            <div
              className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface p-1"
              role="group"
              aria-label="Order side"
            >
              {(["buy", "sell"] as const).map((entry) => (
                <button
                  key={entry}
                  type="button"
                  aria-pressed={side === entry}
                  onClick={() => {
                    setSide(entry);
                    onClearOrderError();
                  }}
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
                <label htmlFor="room-trade-size" className="label">
                  Size (paper USD)
                </label>
                <span className="num text-[11px] text-muted">
                  {side === "buy"
                    ? `Cash ${formatUsd(cashUsd)}`
                    : `Held ${formatUnits(openPosition?.units ?? 0)} ${token.symbol}`}
                </span>
              </div>

              <div className="mt-1.5 flex items-center rounded-lg border border-line-strong bg-surface px-3 focus-within:border-cyan">
                <span className="text-sm text-muted">$</span>
                <input
                  id="room-trade-size"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    onClearOrderError();
                  }}
                  className="num w-full bg-transparent px-2 py-2.5 text-right text-lg font-semibold text-ink outline-none"
                  placeholder="1000"
                />
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setAmount(String(preset));
                      onClearOrderError();
                    }}
                    className="rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-cyan/50 hover:text-ink"
                  >
                    ${preset.toLocaleString("en-US")}
                  </button>
                ))}
                {side === "buy" ? (
                  <button
                    type="button"
                    disabled={!markAvailable}
                    onClick={() => {
                      const maxBuy = maxAffordableBuyNotional(cashUsd, mark.liquidityUsd, feeRate);
                      setAmount(maxBuy > 0 ? maxBuy.toFixed(2) : "0");
                      onClearOrderError();
                    }}
                    className="rounded-md border border-cyan/30 bg-cyan-soft px-2.5 py-1 text-[11px] font-semibold text-cyan transition-colors hover:bg-cyan/20"
                  >
                    Max buy
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      !markAvailable || !openPosition || openPosition.units <= 0 || mark.priceUsd === null
                    }
                    onClick={() => {
                      if (!openPosition || mark.priceUsd === null) return;
                      const sellNotional = Math.min(openPosition.units * mark.priceUsd, capUsd);
                      setAmount(String(sellNotional));
                      onClearOrderError();
                    }}
                    className="rounded-md border border-cyan/30 bg-cyan-soft px-2.5 py-1 text-[11px] font-semibold text-cyan transition-colors hover:bg-cyan/20 disabled:opacity-40"
                  >
                    {openPosition && openPosition.midValueUsd > capUsd ? "Max cap sell" : "Sell all"}
                  </button>
                )}
              </div>
            </div>

            <div className="panel-inset px-3.5 py-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="label">Fill preview</p>
                <span className="text-[10px] text-muted">before confirming</span>
              </div>

              {mark.storm.active && (
                <div className="mb-2.5 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[11px] leading-relaxed text-danger">
                  <span className="font-bold">Volatility storm.</span> Effective pool depth is{" "}
                  <span className="num font-bold">
                    {mark.storm.liquidityMultiplier.toFixed(2)}×
                  </span>{" "}
                  ({formatUsdCompact(mark.liquidityUsd)} vs {formatUsdCompact(mark.baseLiquidityUsd)})
                  until round {mark.storm.endsAtRound}. Slippage is elevated; prices unchanged.
                </div>
              )}

              {!markAvailable ? (
                <div
                  className={`rounded-lg border px-3 py-2.5 text-xs leading-relaxed ${
                    mark.twap?.reason === "warming_up" || mark.twap?.reason === "no_samples"
                      ? "border-warn/30 bg-warn-soft text-warn"
                      : "border-danger/30 bg-danger-soft text-danger"
                  }`}
                >
                  <p className="font-bold">
                    {mark.twap?.reason === "warming_up" || mark.twap?.reason === "no_samples"
                      ? "Live TWAP warming up"
                      : "Mark unavailable — orders paused"}
                  </p>
                  <p className="mt-0.5">
                    {mark.twap?.message ??
                      "No valid CoinGecko TWAP mark is available right now. Prices are never fabricated."}
                  </p>
                </div>
              ) : trimmed === "" ? (
                <p className="rounded-lg border border-dashed border-line-strong bg-card px-3 py-2.5 text-xs text-muted">
                  Enter a paper USD amount above $0 to preview impact and fee.
                </p>
              ) : null}

              {preview && !preview.ok && (
                <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs leading-relaxed text-danger">
                  <p className="font-bold">
                    Order refused: {preview.rejection.code.replaceAll("_", " ")}
                  </p>
                  <p className="mt-0.5">{preview.rejection.message}</p>
                </div>
              )}

              {preview?.ok && (
                <>
                  <div className="mb-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-muted">Order vs 5% pool cap</span>
                      <span
                        className={`num font-bold ${
                          preview.receipt.slippagePct >= 5
                            ? "text-danger"
                            : preview.receipt.slippagePct >= 1.5
                              ? "text-warn"
                              : "text-accent"
                        }`}
                      >
                        {formatPctUnsigned(preview.receipt.slippagePct, 2)} impact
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
                    <Row label="Mid price" value={formatPrice(preview.receipt.midPrice)} />
                    <Row
                      label="Effective price"
                      value={formatPrice(preview.receipt.effectivePrice)}
                      emphasis
                    />
                    <Row
                      label="Slippage"
                      value={formatPctUnsigned(preview.receipt.slippagePct, 2)}
                      hint={`(${formatUsd(preview.receipt.slippageUsd)})`}
                    />
                    <Row
                      label={`Fee (${(preview.receipt.feeRate * 100).toFixed(2)}%)`}
                      value={formatUsd(preview.receipt.feeUsd)}
                    />
                    <Row
                      label="Pool depth"
                      value={formatUsdCompact(preview.receipt.liquidityUsd)}
                      {...(mark.storm.active
                        ? { hint: `${mark.storm.liquidityMultiplier.toFixed(2)}× storm` }
                        : {})}
                    />
                    <Row label="Units" value={formatUnits(preview.receipt.units)} />
                    <Row
                      label={side === "buy" ? "You pay" : "You receive"}
                      value={formatUsd(preview.receipt.totalUsd)}
                      emphasis
                    />
                  </dl>
                </>
              )}

              {balanceBlock && (
                <p className="mt-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                  {balanceBlock}
                </p>
              )}
            </div>

            {orderError && (
              <div className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                <p className="font-bold">Server rejected order ({orderError.code})</p>
                <p className="mt-0.5">{orderError.message}</p>
              </div>
            )}

            <button
              type="button"
              className={
                side === "buy"
                  ? "btn w-full bg-accent py-2.5 text-[#05080d] hover:bg-[#34d399]"
                  : "btn w-full bg-danger py-2.5 text-white hover:bg-[#fb7185]"
              }
              disabled={!canSubmit}
              onClick={submit}
            >
              {orderPending
                ? "Submitting order…"
                : side === "buy"
                  ? "Confirm paper buy"
                  : "Confirm paper sell"}
            </button>

            <div className="flex items-center justify-between border-t border-line pt-3 text-[10px] text-subtle">
              <span>Paper money only.</span>
              <Attribution />
            </div>
          </div>
        )}
      </section>

      {showReceipt && lastReceipt && (
        <section className="card overflow-hidden border-accent/40" aria-label="Latest fill receipt">
          <div className="flex items-center justify-between gap-2 border-b border-line bg-accent-soft/50 px-4 py-3 sm:px-5">
            <div>
              <p className="label text-accent">Fill receipt · round {lastReceipt.round}</p>
              <p className="text-sm font-bold text-ink">
                {lastReceipt.fill.side === "buy" ? "Bought" : "Sold"}{" "}
                {formatUnits(lastReceipt.fill.units)} {token.symbol}
              </p>
            </div>
            <button
              type="button"
              className="text-xs font-semibold text-muted hover:text-ink"
              onClick={() => setShowReceipt(false)}
            >
              Hide
            </button>
          </div>
          <div className="px-4 py-3 sm:px-5">
            <dl className="divide-y divide-line">
              <Row label="Mid price" value={formatPrice(lastReceipt.fill.midPrice)} />
              <Row
                label="Effective price"
                value={formatPrice(lastReceipt.fill.effectivePrice)}
                emphasis
              />
              <Row
                label="Slippage"
                value={formatPctUnsigned(lastReceipt.fill.slippagePct, 2)}
                hint={`(${formatUsd(lastReceipt.fill.slippageUsd)})`}
              />
              <Row label="Fee" value={formatUsd(lastReceipt.fill.feeUsd)} />
              <Row
                label={lastReceipt.fill.side === "buy" ? "Cash spent" : "Cash received"}
                value={formatUsd(lastReceipt.fill.totalUsd)}
                emphasis
              />
              {lastReceipt.fill.side === "sell" && (
                <Row
                  label="Realised PnL"
                  value={formatUsd(lastReceipt.fill.realizedPnlUsd)}
                  tone={lastReceipt.fill.realizedPnlUsd >= 0 ? "text-accent" : "text-danger"}
                />
              )}
              <Row label="Cash after" value={formatUsd(lastReceipt.fill.cashAfterUsd)} />
              <Row label="Pool depth" value={formatUsdCompact(lastReceipt.fill.liquidityUsd)} />
              <Row label="Source" value={lastReceipt.fill.source} />
              <Row
                label={mode === "live" ? "Mark time" : "Scenario time"}
                value={formatDateTime(lastReceipt.fill.timestamp)}
              />
            </dl>
            <div className="mt-2 border-t border-line pt-2">
              <Attribution />
            </div>
          </div>
        </section>
      )}

      {fills.length > 0 && (
        <section className="card overflow-hidden" aria-label="Your room fills">
          <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5 sm:px-5">
            <p className="label">Your fills ({fills.length})</p>
            <span className="text-[10px] text-subtle">Private to you</span>
          </div>
          <ul className="max-h-52 divide-y divide-line overflow-y-auto">
            {fills.map((entry, idx) => (
              <li
                key={`${entry.round}-${entry.fill.timestamp}-${idx}`}
                className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-5"
              >
                <div>
                  <span
                    className={`mr-2 font-bold uppercase ${
                      entry.fill.side === "buy" ? "text-accent" : "text-danger"
                    }`}
                  >
                    {entry.fill.side}
                  </span>
                  <span className="num font-medium text-ink">
                    {formatUnits(entry.fill.units)}
                  </span>
                  <span className="ml-1.5 text-[10px] text-subtle">R{entry.round}</span>
                </div>
                <div className="text-right">
                  <span className="num font-semibold text-ink">
                    {formatUsd(entry.fill.totalUsd)}
                  </span>
                  <span className="num block text-[10px] text-muted">
                    @{formatPrice(entry.fill.effectivePrice)} ·{" "}
                    {formatPctUnsigned(entry.fill.slippagePct, 2)} slip
                    {entry.fill.side === "sell"
                      ? ` · ${formatPct((entry.fill.realizedPnlUsd / Math.max(1e-9, entry.fill.costBasisUsd)) * 100)}`
                      : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
