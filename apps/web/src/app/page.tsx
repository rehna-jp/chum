import Link from "next/link";
import { COINGECKO_ATTRIBUTION } from "@chum/core";
import { BasketPanel } from "@/components/BasketPanel";
import { Attribution } from "@/components/Attribution";
import { getBasketView, getReplayCards } from "@/lib/data";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatUsd,
  formatUsdCompact,
} from "@/lib/format";

export const dynamic = "force-dynamic";

function CheckPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-muted">
      <span className="size-1 rounded-full bg-accent" aria-hidden />
      {children}
    </span>
  );
}

function ReplayCard({
  card,
}: {
  card: ReturnType<typeof getReplayCards>[number];
}) {
  const tone = card.kind === "crash" ? "text-danger bg-danger-soft" : "text-accent bg-accent-soft";
  return (
    <Link
      href={`/token/${card.mint}`}
      className="card group flex flex-col p-5 transition-shadow hover:shadow-[0_2px_20px_rgba(23,25,28,0.06)]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${tone}`}>
          {card.kind}
        </span>
        <span className={`num text-sm font-bold ${card.changePct >= 0 ? "text-accent" : "text-danger"}`}>
          {formatPct(card.changePct)}
        </span>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <h3 className="text-lg font-bold tracking-tight">{card.symbol}</h3>
        <span className="truncate text-xs text-muted">{card.label}</span>
      </div>
      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted">{card.summary}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[11px]">
        <dt className="text-muted">Window</dt>
        <dd className="num text-right">
          {formatDateTime(card.windowStart)} → {formatDateTime(card.windowEnd)}
        </dd>
        <dt className="text-muted">Candles</dt>
        <dd className="num text-right">{card.candleCount.toLocaleString("en-US")} × 1m</dd>
        <dt className="text-muted">Liquidity snapshot</dt>
        <dd className="num text-right">{formatUsdCompact(card.liquidityUsd)}</dd>
        <dt className="text-muted">Fetched</dt>
        <dd className="num text-right">{formatDateTime(card.fetchedAt)}</dd>
      </dl>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-accent">
          Open chart &amp; ticket <span aria-hidden>→</span>
        </span>
        <span className="text-[11px] font-semibold text-muted">
          Cached 1m replay
        </span>
      </div>
    </Link>
  );
}

export default function HomePage() {
  const basket = getBasketView();
  const replays = getReplayCards();
  const rules = basket.rules;

  return (
    <div className="space-y-12">
      <section className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-end">
        <div>
          <p className="label">Long-tail Solana · paper trading</p>
          <h1 className="mt-2 text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl">
            Don&apos;t be the chum.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
            A practice arena for the tokens charts do not explain. Every candidate is screened in
            public, every fill shows its slippage before you confirm, and every number keeps its
            CoinGecko fetch time. All money is paper.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link href="/play" className="btn-primary">
              Enter Replay room <span aria-hidden>→</span>
            </Link>
            <Link href="/#basket" className="btn-ghost">
              Inspect basket
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <CheckPill>Paper money only</CheckPill>
            <CheckPill>Visible pass / fail reasons</CheckPill>
            <CheckPill>Replay works offline</CheckPill>
          </div>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="label">Basket snapshot</p>
            <Attribution />
          </div>
          <p className="num mt-1 text-xs text-muted">{formatDateTime(basket.generatedAt)}</p>
          <div className="mt-5 grid grid-cols-3 gap-3">
            <div>
              <p className="num text-2xl font-bold">{basket.candidates.length}</p>
              <p className="text-[11px] text-muted">candidates</p>
            </div>
            <div>
              <p className="num text-2xl font-bold text-accent">{basket.admitted}</p>
              <p className="text-[11px] text-muted">admitted</p>
            </div>
            <div>
              <p className="num text-2xl font-bold text-danger">{basket.rejected}</p>
              <p className="text-[11px] text-muted">rejected</p>
            </div>
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Target basket size {rules.targetSize}.{" "}
              {basket.targetMet
                ? "The target was met."
                : "The target was not met; a short basket is shown rather than padding it with a weak token."}
            </p>
          </div>
        </div>
      </section>

      <section id="basket" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">The basket filter</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Every discovered candidate is shown, including the ones that failed. A missing number is
              a rejection, never a zero. Open a row for its chart, security facts and fill preview.
            </p>
          </div>
          <Attribution />
        </div>

        <div className="flex flex-wrap gap-2">
          <CheckPill>Liquidity ≥ {formatUsdCompact(rules.minLiquidityUsd)}</CheckPill>
          <CheckPill>Pool age ≥ {rules.minPoolAgeHours}h</CheckPill>
          <CheckPill>Top 10 ≤ {rules.maxTop10HolderPct}%</CheckPill>
          <CheckPill>Mint authority revoked</CheckPill>
          <CheckPill>Freeze authority revoked</CheckPill>
          <CheckPill>Honeypot flagged = reject</CheckPill>
          <CheckPill>
            Unknown honeypot = {rules.rejectUnknownHoneypot ? "reject" : "warning"}
          </CheckPill>
        </div>

        <BasketPanel
          candidates={basket.candidates}
          authoritySource={basket.authoritySource}
          authorityError={basket.authorityError}
        />

        <div className="flex flex-col gap-2 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            Discovery:{" "}
            {basket.discovery
              .map((entry) =>
                entry.error
                  ? `${entry.source} unavailable`
                  : `${entry.source} (${entry.pools} pools, ${entry.used} candidates)`,
              )
              .join(" · ")}
          </p>
          <p className="num">Candidate data fetched {formatDateTime(basket.generatedAt)}</p>
        </div>
        {basket.discovery.some((entry) => entry.error) && (
          <ul className="space-y-1 text-xs text-warn">
            {basket.discovery
              .filter((entry) => entry.error)
              .map((entry) => (
                <li key={entry.source}>
                  <span className="font-semibold">{entry.source}:</span> {entry.error}
                </li>
              ))}
          </ul>
        )}
      </section>

      <section id="replay" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Replay scenarios</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Two real historical windows, cached from CoinGecko minute candles. Replay is a
              single-token teaching scenario, not a basket admission, and its liquidity is a current
              snapshot rather than a historical reserve.
            </p>
          </div>
          <Link href="/play" className="btn-ghost text-xs">
            Open multiplayer room <span aria-hidden>→</span>
          </Link>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {replays.map((card) => (
            <ReplayCard key={card.id} card={card} />
          ))}
        </div>
      </section>

      <section id="method" className="scroll-mt-24">
        <div className="card overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-xl font-bold tracking-tight">Method and assumptions</h2>
            <p className="mt-1 text-sm text-muted">
              The numbers are the product. These are the rules behind them.
            </p>
          </div>
          <div className="grid gap-6 p-5 md:grid-cols-3">
            <div>
              <p className="label">1 · Safety filter</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                A token is admitted only when liquidity, pool age, mint authority, freeze authority,
                holder concentration and the honeypot flag all pass. Unknown values fail closed, and
                every rejection is shown with its own reason.
              </p>
            </div>
            <div>
              <p className="label">2 · Fill model</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                For size s and pool liquidity L, R = L / 2. A buy pays mid × (1 + s/R) × (1 + fee); a
                sell receives mid × (1 − s/(R + s)) × (1 − fee). Fee defaults to{" "}
                {(rules.feeRate * 100).toFixed(2)}%; one trade may not exceed{" "}
                {rules.maxPositionFraction * 100}% of liquidity. This is a constant-product
                approximation, not a route simulation.
              </p>
            </div>
            <div>
              <p className="label">3 · Data provenance</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Prices, candles and reserves are CoinGecko data from a committed snapshot. Each panel
                shows its fetch time and cached values keep the original time. No price is
                interpolated or invented; a missing value renders as unavailable.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-[#fafaf7] px-5 py-3">
            <p className="text-[11px] text-muted">
              Basket rules in force: liquidity ≥ {formatUsd(rules.minLiquidityUsd, 0)} · age ≥{" "}
              {rules.minPoolAgeHours}h · top 10 ≤ {formatPctUnsigned(rules.maxTop10HolderPct)} ·
              authorities revoked.
            </p>
            <Attribution />
          </div>
        </div>
      </section>

      {basket.notes.length > 0 && (
        <section className="text-xs leading-relaxed text-muted">
          <p className="label mb-2">Snapshot notes</p>
          <ul className="list-disc space-y-1 pl-4">
            {basket.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-[11px] text-muted">{COINGECKO_ATTRIBUTION}.</p>
    </div>
  );
}
