import Link from "next/link";
import { PROJECT_NAME } from "@chum/core";
import { WalletButton } from "@/components/WalletButton";

export function SiteHeader({ tagline }: { tagline: string }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/85 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-5 py-3.5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label={`${PROJECT_NAME} home`}>
          <span className="flex size-8 items-center justify-center rounded-lg bg-ink text-sm font-bold text-white">
            C
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-bold tracking-tight">{PROJECT_NAME}</span>
            <span className="hidden text-[11px] text-muted sm:block">{tagline}</span>
          </span>
        </Link>

        <nav className="ml-auto flex items-center gap-1 text-sm">
          <Link
            href="/#basket"
            className="rounded-lg px-3 py-2 text-muted transition-colors hover:bg-white hover:text-ink"
          >
            Basket
          </Link>
          <Link
            href="/#replay"
            className="rounded-lg px-3 py-2 text-muted transition-colors hover:bg-white hover:text-ink"
          >
            Replay
          </Link>
          <Link
            href="/play"
            className="ml-1 rounded-lg bg-ink px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-black"
          >
            Play room
          </Link>
          <div className="ml-1.5">
            <WalletButton />
          </div>
          <span className="ml-2 hidden items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-[11px] font-semibold text-muted lg:inline-flex">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            Paper only
          </span>
        </nav>
      </div>
    </header>
  );
}
