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

function RuleBadge({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="panel-inset px-3 py-2">
      <p className="text-[11px] font-bold text-ink">{title}</p>
      <p className="mt-0.5 text-[10px] leading-snug text-muted">{detail}</p>
    </div>
  );
}

function ReplayCard({
  card,
}: {
  card: ReturnType<typeof getReplayCards>[number];
}) {
  const isCrash = card.kind === "crash";
  return (
    <div className="card flex flex-col justify-between p-5 transition-colors hover:border-line-strong">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              isCrash
                ? "border-danger/30 bg-danger-soft text-danger"
                : "border-accent/30 bg-accent-soft text-accent"
            }`}
          >
            {isCrash ? "Crash scenario" : "Pump scenario"}
          </span>
          <span
            className={`num text-sm font-bold ${
              card.changePct >= 0 ? "text-accent" : "text-danger"
            }`}
          >
            {formatPct(card.changePct)}
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <h3 className="text-lg font-bold tracking-tight text-ink">{card.symbol}</h3>
          <span className="truncate text-xs text-muted">{card.label}</span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">{card.summary}</p>

        <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[11px]">
          <dt className="text-muted">Historical window</dt>
          <dd className="num text-right text-ink">
            {formatDateTime(card.windowStart)} → {formatDateTime(card.windowEnd)}
          </dd>
          <dt className="text-muted">Candles</dt>
          <dd className="num text-right text-ink">
            {card.candleCount.toLocaleString("en-US")} × 1m
          </dd>
          <dt className="text-muted">Liquidity snapshot</dt>
          <dd className="num text-right text-ink">{formatUsdCompact(card.liquidityUsd)}</dd>
          <dt className="text-muted">Cached fetch</dt>
          <dd className="num text-right text-muted">{formatDateTime(card.fetchedAt)}</dd>
        </dl>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Link
          href={`/play?scenario=${encodeURIComponent(card.id)}`}
          className="btn-primary flex-1 text-center"
        >
          Play in Arena →
        </Link>
        <Link href={`/token/${card.mint}`} className="btn-ghost">
          Chart &amp; Ticket
        </Link>
      </div>
    </div>
  );
}

export default function HomePage() {
  let basket: ReturnType<typeof getBasketView> | null = null;
  let replays: ReturnType<typeof getReplayCards> = [];
  let loadError: string | null = null;

  try {
    basket = getBasketView();
    replays = getReplayCards();
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }

  if (loadError !== null || basket === null) {
    return (
      <div className="mx-auto max-w-xl py-12">
        <div className="card border-danger/35 p-6 space-y-3" role="alert">
          <p className="label text-danger">Snapshot unavailable</p>
          <h1 className="text-xl font-bold tracking-tight">Market data could not be loaded</h1>
          <p className="text-xs leading-relaxed text-muted">
            {loadError ?? "Missing committed CoinGecko snapshot."} No prices are fabricated.
          </p>
          <div className="pt-2">
            <Link href="/play" className="btn-primary">
              Open Play Arena
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const rules = basket.rules;

  return (
    <div className="space-y-12">
      {/* Hero + 3-Step Terminal Guide */}
      <section className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-stretch">
        <div className="card flex flex-col justify-between p-6 sm:p-8">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-cyan/30 bg-cyan-soft px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-cyan">
                Solana Long-Tail · Paper Only
              </span>
              <span className="rounded-md border border-line bg-surface px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                Replay + Live TWAP
              </span>
            </div>

            <h1 className="mt-4 text-3xl font-bold leading-[1.08] tracking-tight text-ink sm:text-5xl">
              Learn pool slippage before real money pays for it.
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
              Chum is a multiplayer paper-trading battle royale. Everyone starts with{" "}
              <span className="font-semibold text-ink">$10,000 paper cash</span> and trades real
              Solana tokens backed by CoinGecko pool depth. At each cut, the lowest{" "}
              <span className="font-semibold text-cyan">exit-value</span> portfolios are
              eliminated and their hidden positions are revealed.
            </p>
          </div>

          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/play" className="btn-primary px-5 py-2.5 text-sm">
                Enter Play Arena →
              </Link>
              <Link href="/#basket" className="btn-ghost px-4 py-2.5 text-sm">
                Inspect Safety Screener
              </Link>
              <Link href="/#method" className="text-xs font-semibold text-muted hover:text-cyan">
                How slippage works
              </Link>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-[11px] text-muted">
              <span>Paper money only · Replay works offline with zero setup</span>
              <Attribution />
            </div>
          </div>
        </div>

        {/* How a game works + Live Snapshot Telemetry */}
        <div className="card flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="label text-cyan">How a round works</p>
              <span className="num text-[10px] text-muted">
                {formatDateTime(basket.generatedAt)}
              </span>
            </div>

            <ol className="mt-4 space-y-3">
              <li className="panel-inset flex gap-3 p-3.5">
                <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-cyan-soft text-xs font-bold text-cyan">
                  01
                </span>
                <div>
                  <p className="text-xs font-bold text-ink">Safety-filtered tokens</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    Candidates are checked for pool depth, age, whale share, and revoked mint/freeze
                    authorities. Failed tokens stay visible with exact reasons.
                  </p>
                </div>
              </li>
              <li className="panel-inset flex gap-3 p-3.5">
                <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-xs font-bold text-accent">
                  02
                </span>
                <div>
                  <p className="text-xs font-bold text-ink">Slippage on every fill</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    Orders simulate constant-product impact against real pool liquidity and cap
                    single trades at 5% of pool depth.
                  </p>
                </div>
              </li>
              <li className="panel-inset flex gap-3 p-3.5">
                <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-danger-soft text-xs font-bold text-danger">
                  03
                </span>
                <div>
                  <p className="text-xs font-bold text-ink">Ranked on exit value</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    Your score is what selling 100% right now nets after slippage and fees — never
                    an inflated mid price.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2 border-t border-line pt-4">
            <div className="panel-inset px-3 py-2 text-center">
              <p className="num text-xl font-bold text-ink">{basket.candidates.length}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted">Screened</p>
            </div>
            <div className="panel-inset px-3 py-2 text-center">
              <p className="num text-xl font-bold text-accent">{basket.admitted}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted">Admitted</p>
            </div>
            <div className="panel-inset px-3 py-2 text-center">
              <p className="num text-xl font-bold text-danger">{basket.rejected}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted">Rejected</p>
            </div>
          </div>
        </div>
      </section>

      {/* Playable Arenas */}
      <section id="arenas" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="label text-cyan">Step 1 · Choose how to play</p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-ink">
              Arenas ready to launch
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-sm">
              Replay scenarios run offline from cached CoinGecko 1m candles (default). Live mode
              polls CoinGecko onchain token prices into a 15s TWAP when the server has an API key.
            </p>
          </div>
          <Link href="/play" className="btn-ghost">
            Open Arena Lobby →
          </Link>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {replays.map((card) => (
            <ReplayCard key={card.id} card={card} />
          ))}

          <div className="card flex flex-col justify-between border-cyan/25 p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-md border border-cyan/30 bg-cyan-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan">
                  Live TWAP mode
                </span>
                <span className="num text-[11px] font-semibold text-muted">
                  3s poll · 15s TWAP
                </span>
              </div>
              <h3 className="mt-3 text-lg font-bold tracking-tight text-ink">
                Live Admitted Basket
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Trade any of the {basket.admitted} safety-screened tokens on live CoinGecko onchain
                prices. Marks use a 15-second TWAP and minimum window liquidity to resist thin-pool
                manipulation, falling back cleanly if the feed is unavailable.
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[11px]">
                <dt className="text-muted">Admitted pool</dt>
                <dd className="num text-right text-ink">{basket.admitted} Solana tokens</dd>
                <dt className="text-muted">Fallback</dt>
                <dd className="text-right text-ink">Explicit error state</dd>
                <dt className="text-muted">Source</dt>
                <dd className="text-right text-muted">CoinGecko onchain</dd>
              </dl>
            </div>
            <div className="mt-4 border-t border-line pt-4">
              <Link href="/play" className="btn-ghost w-full">
                Configure in Arena Lobby →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Safety Screener */}
      <section id="basket" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="label text-cyan">Step 2 · Risk screening</p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-ink">
              Token safety screener
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-sm">
              Every candidate from CoinGecko discovery is shown — including rejected tokens so you
              can see exactly why risky pools fail. Click any row to open its chart and slippage
              simulator.
            </p>
          </div>
          <Attribution />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <RuleBadge
            title={`Depth ≥ ${formatUsdCompact(rules.minLiquidityUsd)}`}
            detail="Blocks ultra-thin traps"
          />
          <RuleBadge
            title={`Age ≥ ${rules.minPoolAgeHours}h`}
            detail="Excludes fresh rug launches"
          />
          <RuleBadge
            title={`Top 10 ≤ ${rules.maxTop10HolderPct}%`}
            detail="Limits whale concentration"
          />
          <RuleBadge title="Mint revoked" detail="No infinite token printing" />
          <RuleBadge title="Freeze revoked" detail="Holders cannot be frozen" />
          <RuleBadge
            title="Honeypot check"
            detail={rules.rejectUnknownHoneypot ? "Flagged or unknown rejected" : "Flagged rejected"}
          />
        </div>

        <BasketPanel
          candidates={basket.candidates}
          authoritySource={basket.authoritySource}
          authorityError={basket.authorityError}
        />

        <div className="flex flex-col gap-2 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            Discovery sources:{" "}
            {basket.discovery
              .map((entry) =>
                entry.error
                  ? `${entry.source} unavailable`
                  : `${entry.source} (${entry.pools} pools, ${entry.used} used)`,
              )
              .join(" · ")}
          </p>
          <p className="num">Snapshot fetched {formatDateTime(basket.generatedAt)}</p>
        </div>

        {basket.discovery.some((entry) => entry.error) && (
          <ul className="space-y-1 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
            {basket.discovery
              .filter((entry) => entry.error)
              .map((entry) => (
                <li key={entry.source}>
                  <span className="font-bold">{entry.source}:</span> {entry.error}
                </li>
              ))}
          </ul>
        )}
      </section>

      {/* Math & Provenance */}
      <section id="method" className="scroll-mt-20">
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-5 py-4">
            <div>
              <p className="label text-cyan">Step 3 · Transparent numbers</p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-ink">
                Method, fill model, and assumptions
              </h2>
            </div>
            <Attribution />
          </div>
          <div className="grid gap-5 p-5 md:grid-cols-3">
            <div className="panel-inset p-4">
              <p className="label text-ink">1 · Safety filter</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Tokens must pass liquidity, pool age, mint/freeze revocation, holder concentration,
                and honeypot checks. Missing values fail closed — never silently treated as zero.
              </p>
            </div>
            <div className="panel-inset p-4">
              <p className="label text-ink">2 · AMM fill approximation</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                With R = L / 2: buys pay <span className="num text-ink">mid × (1 + s/R) × (1 + fee)</span>;
                sells net <span className="num text-ink">mid × (1 − s/(R + s)) × (1 − fee)</span>.
                Fee is {(rules.feeRate * 100).toFixed(2)}% and trades cap at{" "}
                {rules.maxPositionFraction * 100}% of pool liquidity.
              </p>
            </div>
            <div className="panel-inset p-4">
              <p className="label text-ink">3 · Honest provenance</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                All prices, candles, and reserves come from CoinGecko with original fetch
                timestamps. If live or cached data is missing, the UI shows an unavailable state
                rather than inventing values.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3 text-[11px] text-muted">
            <span>
              Rules: depth ≥ {formatUsd(rules.minLiquidityUsd, 0)} · age ≥ {rules.minPoolAgeHours}h
              · top 10 ≤ {formatPctUnsigned(rules.maxTop10HolderPct)} · authorities revoked
            </span>
            <span>{COINGECKO_ATTRIBUTION}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
