import type { Metadata } from "next";
import { PROJECT_NAME, PROJECT_TAGLINE } from "@chum/core";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { SolanaWalletProvider } from "@/components/SolanaWalletProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: `${PROJECT_NAME} — paper-trading long-tail Solana`,
    template: `%s · ${PROJECT_NAME}`,
  },
  description:
    "A paper-trading battle royale on long-tail Solana tokens. Real Coingecko prices, visible slippage, and a safety filter that shows every rejection.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SolanaWalletProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-white"
          >
            Skip to content
          </a>
          <SiteHeader tagline={PROJECT_TAGLINE} />
          <main id="main" className="mx-auto w-full max-w-6xl px-5 pb-24 pt-8 sm:px-8">
            {children}
          </main>
          <SiteFooter />
        </SolanaWalletProvider>
      </body>
    </html>
  );
}
