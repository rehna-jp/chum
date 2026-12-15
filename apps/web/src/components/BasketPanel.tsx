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
  { id: "all", label: "All candidates" },
  { id: "admitted", label: "Admitted" },
  { id: "rejected", label: "Rejected" },
];

function sourceLabel(source: string): string {
  if (source === "new_pools") return "new pools";
  if (source === "trending_pools") return "trending";
  if (source === "megafilter") return "megafilter";
  return source;
}

function VerdictBadge({ passed }: { passed: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide ${
        passed ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger"
      }`}
    >
      <span
        className={`size-1.5 rounded-full ${passed ? "bg-accent" : "bg-danger"}`}
        aria-hidden
      />
      {passed ? "PASS" : "FAIL"}
    </span>
  );
}

function Authority({ label, active }: { label: string; active: boolean | null }) {
  const tone =
    active === false
      ? "text-accent"
      : active === true
        ? "text-danger"
        : "text-warn";
  return (
    <span className="whitespace-nowrap">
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
    return `${name}: Coingecko ${cg} · RPC ${chainAuthority(value.onchainAuthority)}`;
  };
  return [
    side("Mint", check.mintAuthority),
    side("Freeze", check.freezeAuthority),
    check.tokenProgram === null ? "" : `Program ${check.tokenProgram}`,
    "Read from the mint account via Solana RPC; current at the fetch time shown above.",
  ]
    .filter((line) => line.length > 0)
    .join(". ");
}

/** The spec 6.7 badge: does the chain agree with Coingecko Token Info? */
function OnchainBadge({ check }: { check: AuthorityCheckView | null }) {
  if (check === null) {
    return (
      <span className="whitespace-nowrap rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-medium text-muted">
        on-chain not checked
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
      ? "on-chain ✓ match"
      : check.overall === "mismatch"
        ? "on-chain ✗ mismatch"
        : check.overall === "error"
          ? "on-chain unavailable"
          : "on-chain · CG unknown";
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
      <span className="font-semibold text-ink">Solana RPC check</span> · {source.checkedCount}/
      {total} mint accounts read on {source.network} via{" "}
      <span className="num">{source.rpcHost}</span> at{" "}
      <span className="num">{formatDateTime(source.generatedAt)}</span>. {source.matchCount} match,{" "}
      {source.mismatchCount} mismatch, {source.uncheckedCount} Coingecko unknown, {source.errorCount}{" "}
      RPC error{source.errorCount === 1 ? "" : "s"}. A match means Coingecko Token Info and the mint
      account agree; hover a badge for both values.
    </p>
  );
}

function CandidateRow({ candidate }: { candidate: BasketCandidateView }) {
  const metrics = candidate.metrics;
  return (
    <Link
      href={`/token/${candidate.mint}`}
      className="group block border-t border-line px-4 py-4 transition-colors first:border-t-0 hover:bg-[#fafaf7] sm:px-5"
    >
      <div className="grid grid-cols-2 items-center gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1.7fr)_84px_repeat(4,minmax(0,0.8fr))_20px]">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold">{candidate.symbol ?? "Unknown"}</span>
            <span className="truncate text-xs text-muted">{candidate.name ?? shortAddress(candidate.mint)}</span>
            {candidate.sources.map((source) => (
              <span
                key={source}
                className="rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-medium text-muted"
              >
                {sourceLabel(source)}
              </span>
            ))}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
            <span className="num">{shortAddress(candidate.mint, 5)}</span>
            <span aria-hidden>·</span>
            <span>{candidate.dexId ?? "unknown dex"}</span>
            <span aria-hidden>·</span>
            <span className="num">{formatPrice(candidate.priceUsd)}</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <span className="label sm:hidden">Verdict</span>
          <VerdictBadge passed={candidate.passed} />
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Liquidity</span>
          <span className="num text-sm">{formatUsdCompact(metrics.liquidityUsd)}</span>
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Pool age</span>
          <span className="num text-sm">{formatAge(metrics.poolAgeHours)}</span>
        </div>

        <div className="flex items-center justify-between gap-2 sm:block">
          <span className="label sm:hidden">Top 10</span>
          <span className="num text-sm">
            {formatPctUnsigned(metrics.top10HolderPct)}
            <span className="ml-1 text-[10px] font-sans text-muted">
              {metrics.top10Source === "top_holders" ? "list" : metrics.top10Source === "token_info" ? "info" : ""}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] sm:flex-col sm:items-start sm:gap-0.5">
          <span className="label sm:hidden">Authorities</span>
          <Authority label="Mint" active={metrics.mintAuthorityActive} />
          <Authority label="Freeze" active={metrics.freezeAuthorityActive} />
          <span className="whitespace-nowrap">
            <span className="text-muted">Honeypot </span>
            <span className={metrics.isHoneypot === "yes" ? "font-semibold text-danger" : "font-semibold text-muted"}>
              {honeypotLabel(metrics.isHoneypot)}
            </span>
          </span>
          <OnchainBadge check={candidate.authorityCheck} />
        </div>

        <span className="hidden justify-self-end text-muted transition-transform group-hover:translate-x-0.5 sm:block" aria-hidden>
          →
        </span>
      </div>

      {candidate.failures.length > 0 && (
        <ul className="mt-3 space-y-1 border-l-2 border-danger/50 pl-3">
          {candidate.failures.map((failure) => (
            <li key={`${failure.code}-${failure.message}`} className="text-xs leading-relaxed text-danger">
              <span className="mr-1.5" aria-hidden>✗</span>
              {failure.message}
              <span className="ml-1.5 text-[11px] text-muted">
                (actual {String(failure.actual ?? "unknown")}, limit {String(failure.limit ?? "—")})
              </span>
            </li>
          ))}
        </ul>
      )}

      {candidate.warnings.length > 0 && (
        <ul className="mt-2 space-y-1 border-l-2 border-warn/40 pl-3">
          {candidate.warnings.map((warning) => (
            <li key={`${warning.code}-${warning.message}`} className="text-[11px] leading-relaxed text-warn">
              <span className="mr-1.5" aria-hidden>⚠</span>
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
  const counts = useMemo(
    () => ({
      all: candidates.length,
      admitted: candidates.filter((candidate) => candidate.passed).length,
      rejected: candidates.filter((candidate) => !candidate.passed).length,
    }),
    [candidates],
  );
  const visible = useMemo(
    () =>
      candidates.filter((candidate) =>
        filter === "all" ? true : filter === "admitted" ? candidate.passed : !candidate.passed,
      ),
    [candidates, filter],
  );

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter candidates">
          {FILTERS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={filter === entry.id}
              onClick={() => setFilter(entry.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === entry.id ? "bg-ink text-white" : "text-muted hover:bg-paper hover:text-ink"
              }`}
            >
              {entry.label} <span className="num ml-0.5 opacity-70">{counts[entry.id]}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto hidden lg:block">
          <Attribution />
        </div>
      </div>

      {(authoritySource !== null || authorityError !== null) && (
        <div className="border-b border-line bg-[#fafaf7] px-4 py-2.5 sm:px-5">
          {authorityError !== null ? (
            <p className="text-[11px] leading-relaxed text-danger">
              The committed on-chain authority check could not be read: {authorityError} No
              match badge is shown for any candidate.
            </p>
          ) : (
            <AuthorityProvenance source={authoritySource} />
          )}
        </div>
      )}

      <div className="hidden grid-cols-[minmax(0,1.7fr)_84px_repeat(4,minmax(0,0.8fr))_20px] gap-x-4 border-b border-line bg-[#fafaf7] px-5 py-2 sm:grid">
        <span className="label">Token</span>
        <span className="label">Verdict</span>
        <span className="label">Liquidity</span>
        <span className="label">Pool age</span>
        <span className="label">Top 10</span>
        <span className="label">Authorities</span>
        <span />
      </div>

      <div>
        {visible.map((candidate) => (
          <CandidateRow key={candidate.mint} candidate={candidate} />
        ))}
        {visible.length === 0 && (
          <p className="px-5 py-10 text-center text-sm text-muted">No candidates match this filter.</p>
        )}
      </div>
    </div>
  );
}
