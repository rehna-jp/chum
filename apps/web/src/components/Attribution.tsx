import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";

/**
 * Required wherever CoinGecko data appears. Label and URL come from the single
 * constant in @chum/core so attribution stays uniform across every screen.
 */
export function Attribution({ className = "" }: { className?: string }) {
  return (
    <a
      href={COINGECKO_ATTRIBUTION_URL}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition-colors hover:text-cyan ${className}`}
    >
      <span className="size-1.5 rounded-full bg-[#8dc63f]" aria-hidden />
      {COINGECKO_ATTRIBUTION}
    </a>
  );
}
