import Link from "next/link";
import { PROJECT_NAME } from "@chum/core";
import { WalletButton } from "@/components/WalletButton";

export function SiteHeader({ tagline }: { tagline: string }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label={`${PROJECT_NAME} home`}>
          <img src="/logo.png" alt="" className="size-8" aria-hidden="true" />
          <span className="flex flex-col leading-tight">
            <span className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink">
              {PROJECT_NAME}
              <span className="hidden rounded border border-line-strong bg-surface px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-muted sm:inline">
                Paper Arena
              </span>
            </span>
            <span className="hidden text-[11px] text-subtle md:block">{tagline}</span>
          </span>
        </Link>

        <nav className="flex flex-wrap items-center gap-1 text-xs font-medium sm:gap-1.5">
          <Link
            href="/#arenas"
            className="rounded-lg px-2.5 py-1.5 text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            Arenas
          </Link>
          <Link
            href="/#basket"
            className="rounded-lg px-2.5 py-1.5 text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            Screener
          </Link>
          <Link
            href="/#method"
            className="hidden rounded-lg px-2.5 py-1.5 text-muted transition-colors hover:bg-surface hover:text-ink sm:inline-flex"
          >
            Math
          </Link>
          <Link
            href="/play"
            className="ml-0.5 rounded-lg bg-cyan px-3 py-1.5 text-xs font-bold text-[#05080d] transition-colors hover:bg-[#67e8f9]"
          >
            Play Arena
          </Link>
          <div className="ml-0.5 sm:ml-1">
            <WalletButton />
          </div>
          <span className="ml-1 hidden items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-accent xl:inline-flex">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            Paper only
          </span>
        </nav>
      </div>
    </header>
  );
}
