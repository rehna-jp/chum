import Link from "next/link";
import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import { Attribution } from "./Attribution";

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-5 py-8 sm:px-8 md:flex-row md:items-start md:justify-between">
        <div className="max-w-md space-y-2">
          <p className="text-sm font-semibold">Paper money. Real market data.</p>
          <p className="text-xs leading-relaxed text-muted">
            Every price, candle and liquidity figure on this site comes from CoinGecko and keeps its
            fetch time. Fills are simulated with a constant-product approximation, not a route
            simulation. No real funds are at risk and nothing here is financial advice.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-xs text-muted md:items-end">
          <Attribution />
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
            Method and assumptions
          </Link>
        </div>
      </div>
    </footer>
  );
}
