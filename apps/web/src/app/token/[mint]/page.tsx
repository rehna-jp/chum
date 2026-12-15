import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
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
    title: token ? `${token.symbol} — chart and fill preview` : "Token not found",
    description: token
      ? `${token.name} (${token.symbol}) paper market view. CoinGecko prices, security checks and a fill preview with slippage.`
      : "This token is not in the current market snapshot.",
  };
}

function ModeBadge({ token }: { token: TokenView }) {
  if (token.mode === "replay") {
    return (
      <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-warn">
        Replay scenario
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
        token.passed ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger"
      }`}
    >
      <span className={`size-1.5 rounded-full ${token.passed ? "bg-accent" : "bg-danger"}`} aria-hidden />
      {token.passed ? "Passed filter" : "Rejected"}
    </span>
  );
}

function Fact({
  label,
  value,
  tone = "",
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="border-t border-line pt-2.5">
      <dt className="label">{label}</dt>
      <dd className={`num mt-1 text-sm font-semibold ${tone}`}>{value}</dd>
      {hint && <p className="mt-0.5 text-[10px] leading-snug text-muted">{hint}</p>}
    </div>
  );
}

function Facts({ token }: { token: TokenView }) {
  if (token.mode === "replay" && token.scenario) {
    const scenario = token.scenario;
    return (
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="label">Scenario facts</p>
          <span className="text-[10px] text-muted">Historical, not live</span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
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
          <p className="text-[10px] text-muted">Candles fetched {formatDateTime(token.chart.fetchedAt)}</p>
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
        <p className="label">Token facts</p>
        <span className="text-[10px] text-muted">CoinGecko token info, pools and top holders</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
        <Fact
          label="Pool liquidity"
          value={formatUsdCompact(metrics.liquidityUsd)}
          hint="Deepest pool reserve_in_usd, used as L"
        />
        <Fact label="Pool age" value={formatAge(metrics.poolAgeHours)} hint="Minimum 24h" />
        <Fact
          label="Top 10 holders"
          value={formatPctUnsigned(metrics.top10HolderPct)}
          hint={
            metrics.top10Source === "top_holders"
              ? "From top_holders, pool/burn addresses removed"
              : metrics.top10Source === "token_info"
                ? "From token-info top_10 figure"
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
          tone={metrics.isHoneypot === "yes" ? "text-danger" : metrics.isHoneypot === "no" ? "text-accent" : "text-warn"}
          hint="Solana detection can be unavailable"
        />
        <Fact
          label="Suspicious reports"
          value={metrics.suspiciousReports === null ? "not reported" : String(metrics.suspiciousReports)}
        />
        <Fact
          label="GT score"
          value={metrics.gtScore === null ? "unavailable" : metrics.gtScore.toFixed(1)}
          hint="CoinGecko trust score, where returned"
        />
        <Fact label="Pool address" value={shortAddress(token.poolAddress, 6)} hint={token.dexId ?? "unknown dex"} />
        <Fact label="Price mark" value={token.price.label} hint={`Fetched ${formatDateTime(token.price.fetchedAt)}`} />
        <Fact
          label="Data fetched"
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

  return (
    <div className="space-y-6">
      <Link href="/#basket" className="text-xs font-semibold text-muted transition-colors hover:text-ink">
        ← Back to the basket
      </Link>

      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ModeBadge token={token} />
            {token.scenario && (
              <span className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold capitalize text-muted">
                {token.scenario.kind}
              </span>
            )}
            <span className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
              {token.mode === "replay" ? "Historical data" : "Snapshot data"}
            </span>
          </div>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            {token.symbol} <span className="text-muted">/ USD</span>
          </h1>
          <p className="mt-1 text-sm text-muted">{token.name}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
            <span className="num">mint {shortAddress(token.mint, 5)}</span>
            <span aria-hidden>·</span>
            <span className="num">pool {shortAddress(token.poolAddress, 5)}</span>
            <span aria-hidden>·</span>
            <span>{token.dexId ?? "unknown dex"}</span>
          </div>
        </div>

        <div className="shrink-0 sm:text-right">
          <p className="num text-3xl font-bold tracking-tight">{formatPrice(token.price.usd)}</p>
          <div className="mt-1 flex items-center gap-2 sm:justify-end">
            <span
              className={`num rounded-full px-2 py-0.5 text-[11px] font-bold ${
                tone === "up"
                  ? "bg-accent-soft text-accent"
                  : tone === "down"
                    ? "bg-danger-soft text-danger"
                    : "bg-paper text-muted"
              }`}
            >
              {formatPct(token.price.changePct)}
            </span>
            <span className="text-[11px] text-muted">{token.price.changeLabel}</span>
          </div>
          <p className="mt-1 text-[10px] text-muted">
            {token.price.label} · fetched {formatDateTime(token.price.fetchedAt)}
          </p>
        </div>
      </header>

      {token.mode === "replay" && token.scenario && (
        <div className="flex flex-col gap-3 rounded-2xl border border-warn/25 bg-warn-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold text-warn">{token.scenario.label}</p>
            <p className="mt-1 text-xs leading-relaxed text-warn">
              {token.scenario.summary} This is a historical replay, not a basket admission: the Live
              safety filter does not apply to a past window. Liquidity is a current snapshot.
            </p>
          </div>
          <Link
            href={`/play?scenario=${encodeURIComponent(token.scenario.id)}`}
            className="btn-primary shrink-0 text-xs"
          >
            Play in room →
          </Link>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <section className="card p-5" aria-label="Price chart">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Price chart</p>
              <p className="mt-0.5 text-sm font-semibold">{token.chart.label}</p>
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
                ? "Minute closes from the cached replay file. No price is interpolated; gaps hold the previous close."
                : "Hourly closes from CoinGecko pool OHLCV. No candle is generated or smoothed."}
            </p>
            <p className="num text-[10px] text-muted">fetched {formatDateTime(token.chart.fetchedAt)}</p>
          </div>
          {token.chart.endpoint && (
            <p className="mt-1 truncate text-[10px] text-muted" title={token.chart.endpoint}>
              {token.chart.endpoint}
            </p>
          )}
        </section>

        <aside className="lg:sticky lg:top-20">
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

        <div className="space-y-6 lg:col-span-2">
          {token.dataErrors.length > 0 && (
            <section className="card border-warn/30 bg-warn-soft p-4" role="alert">
              <p className="text-xs font-bold text-warn">Data notes</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-warn">
                {token.dataErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            <Facts token={token} />

            <div className="space-y-6">
              {token.failures.length > 0 && (
                <section className="card p-5" aria-label="Why this token failed">
                  <p className="label text-danger">Why this candidate failed</p>
                  <ul className="mt-2 space-y-2">
                    {token.failures.map((failure) => (
                      <li key={`${failure.code}-${failure.message}`} className="text-xs leading-relaxed">
                        <span className="mr-1.5 font-bold text-danger" aria-hidden>✗</span>
                        <span className="font-semibold">{failure.message}</span>
                        <span className="mt-0.5 block text-[11px] text-muted">
                          Check {failure.code} · actual {String(failure.actual ?? "unknown")} · limit{" "}
                          {String(failure.limit ?? "—")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {token.warnings.length > 0 && (
                <section className="card p-5" aria-label="Warnings">
                  <p className="label text-warn">Warnings</p>
                  <ul className="mt-2 space-y-1.5">
                    {token.warnings.map((warning) => (
                      <li key={`${warning.code}-${warning.message}`} className="text-xs leading-relaxed text-warn">
                        <span className="mr-1.5" aria-hidden>⚠</span>
                        {warning.message}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {token.failures.length === 0 && token.mode === "market" && (
                <section className="card p-5">
                  <p className="label text-accent">Every check passed</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    Liquidity, pool age, mint and freeze authority, holder concentration and the
                    honeypot flag all passed at the snapshot time. Admission is not a recommendation:
                    the fill model still charges slippage and a fee on every trade.
                  </p>
                </section>
              )}

              <section className="card p-5" aria-label="Assumptions and disclosures">
                <p className="label">Assumptions and disclosures</p>
                <ul className="mt-2 space-y-2 text-[11px] leading-relaxed text-muted">
                  {token.disclosures.map((disclosure) => (
                    <li key={disclosure} className="flex gap-2">
                      <span className="mt-1.5 size-1 shrink-0 rounded-full bg-[#b9bdb5]" aria-hidden />
                      <span>{disclosure}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                  <p className="text-[10px] text-muted">Paper money only. No real funds are at risk.</p>
                  <Attribution />
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-muted">
        Prices shown in USD. Liquidity at {formatUsdCompact(token.liquidity.usd)}, fetched{" "}
        {formatDateTime(token.liquidity.fetchedAt)}. Mid price {formatPrice(token.price.usd)}.
      </p>
    </div>
  );
}
