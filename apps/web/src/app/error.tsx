"use client";

import Link from "next/link";
import { Attribution } from "@/components/Attribution";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl py-12">
      <div className="card border-danger/40 p-6 space-y-4" role="alert">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-danger-soft px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-danger">
            Data or view error
          </span>
          <Attribution />
        </div>
        <h1 className="text-xl font-bold tracking-tight">Something could not be loaded</h1>
        <p className="text-xs leading-relaxed text-muted">
          {error.message || "The page hit an unexpected error while reading market or room data. No prices are fabricated."}
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          <button type="button" onClick={reset} className="btn-primary">
            Retry
          </button>
          <Link href="/" className="btn-ghost">
            Back to overview
          </Link>
          <Link href="/play" className="btn-ghost">
            Open Play Arena
          </Link>
        </div>
      </div>
    </div>
  );
}
