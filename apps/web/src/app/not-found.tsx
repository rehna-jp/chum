import Link from "next/link";
import { Attribution } from "@/components/Attribution";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl py-12">
      <div className="card p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-warn">
            404 · Not found
          </span>
          <Attribution />
        </div>
        <h1 className="text-xl font-bold tracking-tight">Token or page not in snapshot</h1>
        <p className="text-xs leading-relaxed text-muted">
          This Solana mint is not part of the committed CoinGecko basket snapshot or Replay
          scenarios. Return to the screener to inspect available tokens or launch an arena room.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          <Link href="/#basket" className="btn-primary">
            Browse safety screener
          </Link>
          <Link href="/play" className="btn-ghost">
            Enter Play Arena
          </Link>
        </div>
      </div>
    </div>
  );
}
