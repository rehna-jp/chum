import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MAX_POSITION_FRACTION_OF_LIQUIDITY } from "@chum/core";
import { Attribution } from "@/components/Attribution";
import { PriceChart } from "@/components/PriceChart";
import { TradeTicket } from "@/components/TradeTicket";
import { getTokenView } from "@/lib/data";
import {
  authorityLabel,
  changeTone,
  formatAge,
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatPrice,
  formatUsdCompact,
  honeypotLabel,
  shortAddress,
} from "@/lib/format";
import type { TokenView } from "@/lib/types";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ mint: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { mint } = await params;
  const token = getTokenView(mint);
  return {
    title: token ? `${token.symbol} — terminal & slippage preview` : "Token not found",
    description: token
      ? `${token.name} (${token.symbol}) paper market terminal. CoinGecko prices, safety checks, and constant-product slippage preview.`
      : "This token is not in the current market snapshot.",
  };
}

function ModeBadge({ token }: { token: TokenView }) {
  if (token.mode === "replay") {
    return (
      <span className="rounded-md border border-warn/30 bg-warn-soft px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-warn">
        Replay scenario
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
        token.passed
          ? "border-accent/30 bg-accent-soft text-accent"
          : "border-danger/30 bg-danger-soft text-danger"
      }`}
    >
      <span
        className={`size-1.5 rounded-full ${token.passed ? "bg-accent" : "bg-danger"}`}
        aria-hidden
      />
      {token.passed ? "Screener pass" : "Screener fail"}
    </span>
  );
}

function Fact({
  label,
  value,
  tone = "text-ink",
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="panel-inset p-3">
      <dt className="label">{label}</dt>
      <dd className={`num mt-1 text-sm font-semibold ${tone}`}>{value}</dd>
      {hint && <p className="mt-0.5 text-[10px] leading-snug text-subtle">{hint}</p>}
    </div>
  );
}

function Facts({ token }: { token: TokenView }) {
  if (token.mode === "replay" && token.scenario) {
    const scenario = token.scenario;
    return (
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="label text-cyan">Scenario telemetry</p>
          <span className="text-[10px] text-muted">Historical, not live</span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Fact label="Window start" value={formatDateTime(scenario.windowStart)} />
          <Fact label="Window end" value={formatDateTime(scenario.windowEnd)} />
          <Fact label="Real candles" value={`${scenario.candleCount.toLocaleString("en-US")} × 1m`} />
          <Fact
            label="Window change"
            value={formatPct(scenario.changePct ?? token.price.changePct)}
            tone={(scenario.changePct ?? 0) >= 0 ? "text-accent" : "text-danger"}
          />
          <Fact
            label="Max drawdown"
            value={formatPct(scenario.maxDrawdownPct)}
            tone="text-danger"
            hint="Peak to trough, close basis"
          />
          <Fact
            label="Max run-up"
            value={formatPct(scenario.maxRunupPct)}
            tone="text-accent"
            hint="Trough to peak, close basis"
          />
          <Fact label="Window volume" value={formatUsdCompact(scenario.totalVolumeUsd)} />
          <Fact
            label="Liquidity snapshot"
            value={formatUsdCompact(token.liquidity.usd)}
            hint={`Fetched ${formatDateTime(token.liquidity.fetchedAt)}`}
          />
          <Fact label="Pool" value={shortAddress(token.poolAddress, 6)} hint={token.dexId ?? "unknown dex"} />
        </dl>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <p className="num text-[10px] text-muted">
            Candles fetched {formatDateTime(token.chart.fetchedAt)}
          </p>
          <Attribution />
        </div>
      </section>
    );
  }

  const metrics = token.metrics;
  if (!metrics) return null;
  const authorityTone = (active: boolean | null) =>
    active === false ? "text-accent" : active === true ? "text-danger" : "text-warn";

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="label text-cyan">On-chain &amp; CoinGecko checks</p>
        <span className="text-[10px] text-muted">Token info, pools &amp; holders</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Fact
          label="Pool depth (L)"
          value={formatUsdCompact(metrics.liquidityUsd)}
          hint="Deepest pool reserve_in_usd"
        />
        <Fact label="Pool age" value={formatAge(metrics.poolAgeHours)} hint="Rule: ≥ 24h" />
        <Fact
          label="Top 10 holders"
          value={formatPctUnsigned(metrics.top10HolderPct)}
          hint={
            metrics.top10Source === "top_holders"
              ? "top_holders (excl. pool/burn)"
              : metrics.top10Source === "token_info"
                ? "token_info top_10"
                : "Unavailable"
          }
        />
        <Fact
          label="Holders"
          value={metrics.holdersCount === null ? "unknown" : metrics.holdersCount.toLocaleString("en-US")}
        />
        <Fact
          label="Mint authority"
          value={authorityLabel(metrics.mintAuthorityActive)}
          tone={authorityTone(metrics.mintAuthorityActive)}
        />
        <Fact
          label="Freeze authority"
          value={authorityLabel(metrics.freezeAuthorityActive)}
          tone={authorityTone(metrics.freezeAuthorityActive)}
        />
        <Fact
          label="Honeypot"
          value={honeypotLabel(metrics.isHoneypot)}
          tone={
            metrics.isHoneypot === "yes"
              ? "text-danger"
              : metrics.isHoneypot === "no"
                ? "text-accent"
                : "text-warn"
          }
          hint="Solana detection may be unknown"
        />
        <Fact
          label="Sus reports"
          value={metrics.suspiciousReports === null ? "not reported" : String(metrics.suspiciousReports)}
        />
        <Fact
          label="GT score"
          value={metrics.gtScore === null ? "unavailable" : metrics.gtScore.toFixed(1)}
          hint="CoinGecko pool trust score"
        />
        <Fact label="Pool address" value={shortAddress(token.poolAddress, 6)} hint={token.dexId ?? "unknown dex"} />
        <Fact label="Price mark" value={token.price.label} hint={`Fetched ${formatDateTime(token.price.fetchedAt)}`} />
        <Fact
          label="Token info"
          value={formatDateTime(token.provenance?.tokenInfoFetchedAt ?? null)}
          hint={`Pools ${formatDateTime(token.provenance?.poolsFetchedAt ?? null)}`}
        />
      </dl>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <a
          className="link text-[11px] text-muted"
          href={`https://solscan.io/token/${token.mint}`}
          target="_blank"
          rel="noreferrer"
        >
          View mint on Solscan ↗
        </a>
        <Attribution />
      </div>
    </section>
  );
}

export default async function TokenPage({ params }: PageProps) {
  const { mint } = await params;
  const token = getTokenView(mint);
  if (!token) notFound();

  const tone = changeTone(token.price.changePct);
  const maxTradeUsd =
    token.liquidity.usd !== null ? token.liquidity.usd * MAX_POSITION_FRACTION_OF_LIQUIDITY : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/#basket" className="text-xs font-semibold text-muted transition-colors hover:text-cyan">
          ← Back to Safety Screener
        </Link>
        <Attribution />
      </div>

      {/* Mirrorlane-style Ticker Bar */}
      <header className="card p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <ModeBadge token={token} />
              {token.scenario && (
                <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase text-muted">
                  {token.scenario.kind}
                </span>
              )}
              <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted">
                {token.mode === "replay" ? "Cached 1m replay" : "Cached snapshot"}
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                {token.symbol} <span className="text-subtle">/ USD</span>
              </h1>
              <span className="text-sm text-muted">{token.name}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
              <span className="num">mint {shortAddress(token.mint, 5)}</span>
              <span aria-hidden>·</span>
              <span className="num">pool {shortAddress(token.poolAddress, 5)}</span>
              <span aria-hidden>·</span>
              <span>{token.dexId ?? "unknown dex"}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-center sm:gap-6">
            <div>
              <p className="label">Mark price</p>
              <p className="num mt-0.5 text-xl font-bold text-ink">{formatPrice(token.price.usd)}</p>
              <p className="num text-[10px] text-subtle">{formatDateTime(token.price.fetchedAt)}</p>
            </div>
            <div>
              <p className="label">{token.price.changeLabel}</p>
              <p
                className={`num mt-0.5 text-base font-bold ${
                  tone === "up" ? "text-accent" : tone === "down" ? "text-danger" : "text-muted"
                }`}
              >
                {formatPct(token.price.changePct)}
              </p>
            </div>
            <div>
              <p className="label">Pool depth</p>
              <p className="num mt-0.5 text-base font-bold text-ink">
                {formatUsdCompact(token.liquidity.usd)}
              </p>
            </div>
            <div>
              <p className="label">5% max trade</p>
              <p className="num mt-0.5 text-base font-bold text-cyan">
                {formatUsdCompact(maxTradeUsd)}
              </p>
            </div>
            {token.mode === "replay" && token.scenario ? (
              <Link
                href={`/play?scenario=${encodeURIComponent(token.scenario.id)}`}
                className="btn-primary col-span-2 sm:col-span-1"
              >
                Play in Arena →
              </Link>
            ) : token.passed ? (
              <Link href="/play" className="btn-primary col-span-2 sm:col-span-1">
                Play Live / Replay →
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      {token.mode === "replay" && token.scenario && (
        <div className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-xs leading-relaxed text-warn">
          <span className="font-bold">{token.scenario.label}: </span>
          {token.scenario.summary} Replay uses historical candles and a current liquidity snapshot — it
          is not a live safety-basket admission.
        </div>
      )}

      {/* Split Terminal Grid */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="space-y-5">
          <section className="card p-5" aria-label="Price chart">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="label text-cyan">Price &amp; volume</p>
                <p className="mt-0.5 text-sm font-semibold text-ink">{token.chart.label}</p>
              </div>
              <Attribution />
            </div>

            <div className="mt-4">
              <PriceChart
                candles={token.chart.candles}
                timeframe={token.chart.timeframe}
                symbol={token.symbol}
                error={token.chart.error ?? token.dataErrors[0] ?? null}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <p className="text-[10px] text-muted">
                {token.mode === "replay"
                  ? "Minute closes from cached CoinGecko candles. Missing minutes hold the prior close."
                  : "Hourly closes from CoinGecko pool OHLCV. No synthetic candles."}
              </p>
              <p className="num text-[10px] text-muted">
                fetched {formatDateTime(token.chart.fetchedAt)}
              </p>
            </div>
            {token.chart.endpoint && (
              <p className="num mt-1 truncate text-[10px] text-subtle" title={token.chart.endpoint}>
                {token.chart.endpoint}
              </p>
            )}
          </section>

          {token.dataErrors.length > 0 && (
            <section className="card border-warn/30 bg-warn-soft p-4" role="alert">
              <p className="text-xs font-bold text-warn">Data notices</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-warn">
                {token.dataErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </section>
          )}

          <Facts token={token} />

          <div className="grid gap-5 md:grid-cols-2">
            {token.failures.length > 0 && (
              <section className="card border-danger/30 p-5" aria-label="Why this token failed">
                <p className="label text-danger">Why this candidate failed</p>
                <ul className="mt-2.5 space-y-2.5">
                  {token.failures.map((failure) => (
                    <li key={`${failure.code}-${failure.message}`} className="text-xs leading-relaxed">
                      <span className="mr-1.5 font-bold text-danger" aria-hidden>
                        ✗
                      </span>
                      <span className="font-semibold text-ink">{failure.message}</span>
                      <span className="num mt-0.5 block text-[10px] text-muted">
                        {failure.code} · actual {String(failure.actual ?? "unknown")} · limit{" "}
                        {String(failure.limit ?? "—")}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {token.warnings.length > 0 && (
              <section className="card border-warn/30 p-5" aria-label="Warnings">
                <p className="label text-warn">Warnings</p>
                <ul className="mt-2 space-y-1.5">
                  {token.warnings.map((warning) => (
                    <li
                      key={`${warning.code}-${warning.message}`}
                      className="text-xs leading-relaxed text-warn"
                    >
                      <span className="mr-1.5" aria-hidden>
                        ⚠
                      </span>
                      {warning.message}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {token.failures.length === 0 && token.mode === "market" && (
              <section className="card border-accent/30 p-5">
                <p className="label text-accent">All safety checks passed</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Liquidity, pool age, mint/freeze revocation, holder distribution, and honeypot
                  status all passed at snapshot time. Passing the filter does not eliminate market or
                  slippage risk.
                </p>
              </section>
            )}

            <section className="card p-5" aria-label="Assumptions and disclosures">
              <p className="label">Assumptions &amp; provenance</p>
              <ul className="mt-2 space-y-2 text-[11px] leading-relaxed text-muted">
                {token.disclosures.map((disclosure) => (
                  <li key={disclosure} className="flex gap-2">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
                    <span>{disclosure}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                <p className="text-[10px] text-subtle">Paper money only.</p>
                <Attribution />
              </div>
            </section>
          </div>
        </div>

        <aside className="lg:sticky lg:top-18">
          <TradeTicket
            mint={token.mint}
            symbol={token.symbol}
            mode={token.mode}
            midPrice={token.price.usd}
            liquidityUsd={token.liquidity.usd}
            priceLabel={token.price.label}
            priceFetchedAt={token.price.fetchedAt}
            liquiditySource={token.liquidity.source}
            liquidityFetchedAt={token.liquidity.fetchedAt}
            liquidityNote={token.liquidity.note}
          />
        </aside>
      </div>
    </div>
  );
}
