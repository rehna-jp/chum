"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { AuthorityCheckView, AuthoritySourceView, BasketCandidateView } from "@/lib/types";
import {
  authorityLabel,
  formatAge,
  formatDateTime,
  formatPrice,
  formatPctUnsigned,
  formatUsdCompact,
  honeypotLabel,
  shortAddress,
} from "@/lib/format";
import { Attribution } from "./Attribution";

type Filter = "all" | "admitted" | "rejected";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All screened" },
  { id: "admitted", label: "Admitted" },
  { id: "rejected", label: "Rejected" },
];

function sourceLabel(source: string): string {
  if (source === "new_pools") return "New pools";
  if (source === "trending_pools") return "Trending";
  if (source === "megafilter") return "Megafilter";
  return source;
}

function VerdictBadge({ passed }: { passed: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
        passed
          ? "border-accent/30 bg-accent-soft text-accent"
          : "border-danger/30 bg-danger-soft text-danger"
      }`}
    >
      <span
        className={`size-1.5 rounded-full ${passed ? "bg-accent" : "bg-danger"}`}
        aria-hidden
      />
      {passed ? "Pass" : "Fail"}
    </span>
  );
}

function AuthorityPill({ label, active }: { label: string; active: boolean | null }) {
  const tone =
    active === false ? "text-accent" : active === true ? "text-danger" : "text-warn";
  return (
    <span className="whitespace-nowrap text-[11px]">
      <span className="text-muted">{label} </span>
      <span className={`font-semibold ${tone}`}>{authorityLabel(active)}</span>
    </span>
  );
}

function chainAuthority(value: string | null): string {
  return value === null ? "revoked" : `active (${shortAddress(value, 4)})`;
}

function authorityDetail(check: AuthorityCheckView): string {
  if (check.status === "error") {
    return `On-chain check failed: ${check.error ?? "unknown RPC error"}. No match is claimed.`;
  }
  const side = (name: string, value: AuthorityCheckView["mintAuthority"]): string => {
    if (value === null) return `${name}: not checked`;
    const cg =
      value.coingeckoActive === null
        ? "unknown"
        : value.coingeckoActive
          ? "active"
          : "revoked";
    return `${name}: CoinGecko ${cg} · Solana RPC ${chainAuthority(value.onchainAuthority)}`;
  };
  return [
    side("Mint", check.mintAuthority),
    side("Freeze", check.freezeAuthority),
    check.tokenProgram === null ? "" : `Program ${check.tokenProgram}`,
    "Read from the Solana mint account via RPC.",
  ]
    .filter((line) => line.length > 0)
    .join(". ");
}

function OnchainBadge({ check }: { check: AuthorityCheckView | null }) {
  if (check === null) {
    return (
      <span className="whitespace-nowrap rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted">
        RPC not checked
      </span>
    );
  }
  const style =
    check.overall === "match"
      ? "border-accent/30 bg-accent-soft text-accent"
      : check.overall === "mismatch"
        ? "border-danger/30 bg-danger-soft text-danger"
        : "border-warn/30 bg-warn-soft text-warn";
  const label =
    check.overall === "match"
      ? "On-chain ✓ match"
      : check.overall === "mismatch"
        ? "On-chain ✗ mismatch"
        : check.overall === "error"
          ? "RPC unavailable"
          : "On-chain · CG unknown";
  return (
    <span
      title={authorityDetail(check)}
      className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-semibold ${style}`}
    >
      {label}
    </span>
  );
}

function AuthorityProvenance({ source }: { source: AuthoritySourceView | null }) {
  if (source === null) return null;
  const total = source.checkedCount + source.errorCount;
  return (
    <p className="text-[11px] leading-relaxed text-muted">
      <span className="font-semibold text-ink">Solana RPC cross-check</span> · {source.checkedCount}/
      {total} mints verified on <span className="text-ink">{source.network}</span> via{" "}
      <span className="num text-ink">{source.rpcHost}</span> ({formatDateTime(source.generatedAt)}).{" "}
      <span className="text-accent">{source.matchCount} match</span>,{" "}
      <span className={source.mismatchCount > 0 ? "text-danger" : ""}>
        {source.mismatchCount} mismatch
      </span>
      , {source.uncheckedCount} CoinGecko unknown, {source.errorCount} error
      {source.errorCount === 1 ? "" : "s"}. Hover any badge to inspect both values.
    </p>
  );
}

function CandidateRow({ candidate }: { candidate: BasketCandidateView }) {
  const metrics = candidate.metrics;
  return (
    <Link
      href={`/token/${candidate.mint}`}
      className="group block border-t border-line px-4 py-3.5 transition-colors first:border-t-0 hover:bg-surface sm:px-5"
    >
      <div className="grid grid-cols-2 items-center gap-x-4 gap-y-2.5 sm:grid-cols-[minmax(0,1.7fr)_76px_repeat(4,minmax(0,0.85fr))_76px]">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-bold text-ink group-hover:text-cyan">
              {candidate.symbol ?? "Unknown"}
            </span>
            <span className="truncate text-xs text-muted">
              {candidate.name ?? shortAddress(candidate.mint)}
            </span>
            {candidate.sources.map((source) => (
              <span
                key={source}
                className="rounded border border-line bg-surface px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted"
              >
                {sourceLabel(source)}
              </span>
            ))}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
            <span className="num text-subtle">{shortAddress(candidate.mint, 5)}</span>
            <span aria-hidden>·</span>
            <span>{candidate.dexId ?? "unknown dex"}</span>
            <span aria-hidden>·</span>
            <span className="num font-medium text-ink">{formatPrice(candidate.priceUsd)}</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <span className="label sm:hidden">Verdict</span>
          <VerdictBadge passed={candidate.passed} />
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Pool depth</span>
          <span className="num text-xs font-semibold text-ink">
            {formatUsdCompact(metrics.liquidityUsd)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Pool age</span>
          <span className="num text-xs text-ink">{formatAge(metrics.poolAgeHours)}</span>
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Top 10</span>
          <span className="num text-xs text-ink">
            {formatPctUnsigned(metrics.top10HolderPct)}
            <span className="ml-1 font-sans text-[10px] text-subtle">
              {metrics.top10Source === "top_holders"
                ? "list"
                : metrics.top10Source === "token_info"
                  ? "info"
                  : ""}
            </span>
          </span>
        </div>

        <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:col-span-1 sm:flex-col sm:items-start sm:gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <AuthorityPill label="Mint" active={metrics.mintAuthorityActive} />
            <AuthorityPill label="Freeze" active={metrics.freezeAuthorityActive} />
            <span className="whitespace-nowrap text-[11px]">
              <span className="text-muted">Honeypot </span>
              <span
                className={
                  metrics.isHoneypot === "yes"
                    ? "font-semibold text-danger"
                    : "font-semibold text-muted"
                }
              >
                {honeypotLabel(metrics.isHoneypot)}
              </span>
            </span>
          </div>
          <OnchainBadge check={candidate.authorityCheck} />
        </div>

        <span className="hidden justify-self-end text-[11px] font-semibold text-cyan opacity-80 transition-all group-hover:translate-x-0.5 group-hover:opacity-100 sm:inline-flex">
          Inspect →
        </span>
      </div>

      {candidate.failures.length > 0 && (
        <ul className="mt-2.5 space-y-1 rounded-lg border border-danger/25 bg-danger-soft/60 px-3 py-2">
          {candidate.failures.map((failure) => (
            <li
              key={`${failure.code}-${failure.message}`}
              className="text-[11px] leading-relaxed text-danger"
            >
              <span className="mr-1.5 font-bold" aria-hidden>
                ✗
              </span>
              <span className="font-medium">{failure.message}</span>
              <span className="num ml-1.5 text-[10px] text-muted">
                (actual {String(failure.actual ?? "unknown")}, limit {String(failure.limit ?? "—")})
              </span>
            </li>
          ))}
        </ul>
      )}

      {candidate.warnings.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-lg border border-warn/25 bg-warn-soft/60 px-3 py-1.5">
          {candidate.warnings.map((warning) => (
            <li
              key={`${warning.code}-${warning.message}`}
              className="text-[11px] leading-relaxed text-warn"
            >
              <span className="mr-1.5" aria-hidden>
                ⚠
              </span>
              {warning.message}
            </li>
          ))}
        </ul>
      )}
    </Link>
  );
}

export function BasketPanel({
  candidates,
  authoritySource,
  authorityError,
}: {
  candidates: BasketCandidateView[];
  authoritySource: AuthoritySourceView | null;
  authorityError: string | null;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(
    () => ({
      all: candidates.length,
      admitted: candidates.filter((candidate) => candidate.passed).length,
      rejected: candidates.filter((candidate) => !candidate.passed).length,
    }),
    [candidates],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter((candidate) => {
      if (filter === "admitted" && !candidate.passed) return false;
      if (filter === "rejected" && candidate.passed) return false;
      if (!q) return true;
      return (
        (candidate.symbol ?? "").toLowerCase().includes(q) ||
        (candidate.name ?? "").toLowerCase().includes(q) ||
        candidate.mint.toLowerCase().includes(q)
      );
    });
  }, [candidates, filter, query]);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter candidates">
          {FILTERS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={filter === entry.id}
              onClick={() => setFilter(entry.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === entry.id
                  ? "bg-cyan text-[#05080d]"
                  : "text-muted hover:bg-surface hover:text-ink"
              }`}
            >
              {entry.label}{" "}
              <span className="num ml-0.5 opacity-75">{counts[entry.id]}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-1 items-center justify-end gap-3 sm:flex-initial">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter symbol or mint…"
            aria-label="Filter tokens by symbol or mint"
            className="w-full max-w-52 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-subtle outline-none focus:border-cyan"
          />
          <div className="hidden lg:block">
            <Attribution />
          </div>
        </div>
      </div>

      {(authoritySource !== null || authorityError !== null) && (
        <div className="border-b border-line bg-surface/70 px-4 py-2.5 sm:px-5">
          {authorityError !== null ? (
            <p className="text-[11px] leading-relaxed text-danger">
              Committed on-chain authority check could not be read: {authorityError}. No match
              badge is shown.
            </p>
          ) : (
            <AuthorityProvenance source={authoritySource} />
          )}
        </div>
      )}

      <div className="hidden grid-cols-[minmax(0,1.7fr)_76px_repeat(4,minmax(0,0.85fr))_76px] gap-x-4 border-b border-line bg-surface px-5 py-2 sm:grid">
        <span className="label">Token</span>
        <span className="label">Status</span>
        <span className="label">Pool depth</span>
        <span className="label">Age</span>
        <span className="label">Top 10</span>
        <span className="label">Security &amp; RPC</span>
        <span className="label text-right">Trade</span>
      </div>

      <div>
        {visible.map((candidate) => (
          <CandidateRow key={candidate.mint} candidate={candidate} />
        ))}
        {visible.length === 0 && (
          <div className="px-5 py-10 text-center">
            <p className="text-sm font-semibold text-ink">No matching tokens</p>
            <p className="mt-1 text-xs text-muted">
              Try clearing the search query or switching back to All screened.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
