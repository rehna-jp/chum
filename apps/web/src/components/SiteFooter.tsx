import Link from "next/link";
import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import { Attribution } from "./Attribution";

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-card/80">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-7 sm:px-6 md:flex-row md:items-start md:justify-between lg:px-8">
        <div className="max-w-lg space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-wider text-ink">
            Paper money only · Real CoinGecko market data
          </p>
          <p className="text-xs leading-relaxed text-muted">
            Every price, candle, and pool reserve comes from CoinGecko and preserves its fetch
            timestamp. Fills use a constant-product slippage model, not a route simulation. No
            real funds or wagering are involved.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-xs text-muted md:items-end">
          <Attribution />
          <div className="flex flex-wrap items-center gap-4">
            <a
              className="link"
              href={COINGECKO_ATTRIBUTION_URL}
              target="_blank"
              rel="noreferrer"
              title={COINGECKO_ATTRIBUTION}
            >
              coingecko.com
            </a>
            <Link className="link" href="/#method">
              Slippage math &amp; assumptions
            </Link>
            <Link className="link" href="/play">
              Play Arena
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
