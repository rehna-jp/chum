/** Presentation helpers. Every one handles null as "unavailable", never zero. */

export function formatUsd(value: number | null | undefined, maxFractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: maxFractionDigits,
  });
}

/** Compact USD for liquidity and volume figures. */
export function formatUsdCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `$${(value / 1_000).toFixed(1)}k`;
  return formatUsd(value, abs < 1 ? 4 : 2);
}

/** Token prices need significant digits, not two decimal places. */
export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  if (value === 0) return "$0.00";
  const abs = Math.abs(value);
  if (abs >= 1) return `$${value.toFixed(4)}`;
  if (abs >= 0.01) return `$${value.toFixed(6)}`;
  if (abs >= 0.0001) return `$${value.toFixed(8)}`;
  return `$${value.toPrecision(6)}`;
}

export function formatUnits(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  return value.toLocaleString("en-US", {
    maximumSignificantDigits: 8,
    maximumFractionDigits: 6,
  });
}

export function formatPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  const abs = Math.abs(value);
  const places = abs > 0 && abs < 10 ** -digits ? 6 : digits;
  return `${value >= 0 ? "+" : ""}${value.toFixed(places)}%`;
}

export function formatPctUnsigned(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  const abs = Math.abs(value);
  const places = abs > 0 && abs < 10 ** -digits ? 6 : digits;
  return `${value.toFixed(places)}%`;
}

export function formatAge(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "unknown";
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours / 24)}d`;
}

export function shortAddress(address: string, visible = 4): string {
  if (address.length <= visible * 2 + 3) return address;
  return `${address.slice(0, visible)}…${address.slice(-visible)}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString("en-GB", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }) + " UTC";
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
  });
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleTimeString("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function changeTone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

export function authorityLabel(active: boolean | null): string {
  if (active === null) return "unknown";
  return active ? "active" : "revoked";
}

export function honeypotLabel(value: string | null): string {
  if (value === "yes") return "flagged";
  if (value === "no") return "clear";
  return "unknown";
}
