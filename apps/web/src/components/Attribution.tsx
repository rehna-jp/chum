import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";

/**
 * Required wherever Coingecko data appears. The label and URL come from the one
 * constant in packages/core so the attribution cannot drift between screens.
 */
export function Attribution({ className = "" }: { className?: string }) {
  return (
    <a
      href={COINGECKO_ATTRIBUTION_URL}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition-colors hover:text-ink ${className}`}
    >
      <span className="size-1 rounded-full bg-[#8dc63f]" aria-hidden />
      {COINGECKO_ATTRIBUTION}
    </a>
  );
}
