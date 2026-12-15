import type { Metadata } from "next";
import { PROJECT_NAME, PROJECT_TAGLINE } from "@chum/core";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { SolanaWalletProvider } from "@/components/SolanaWalletProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: `${PROJECT_NAME} — paper-trading arena for long-tail Solana`,
    template: `%s · ${PROJECT_NAME}`,
  },
  description:
    "A multiplayer paper-trading battle royale on long-tail Solana tokens. Real CoinGecko prices, constant-product slippage, and exit-value elimination cuts.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen flex flex-col">
        <SolanaWalletProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-cyan focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-[#05080d]"
          >
            Skip to content
          </a>
          <SiteHeader tagline={PROJECT_TAGLINE} />
          <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 pb-20 pt-6 sm:px-6 lg:px-8">
            {children}
          </main>
          <SiteFooter />
        </SolanaWalletProvider>
      </body>
    </html>
  );
}
