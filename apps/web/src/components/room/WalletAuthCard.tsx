"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PROJECT_NAME } from "@chum/core";
import {
  SOLANA_CLUSTER,
  formatWalletAuthMessage,
  type WelcomeMessage,
} from "@chum/protocol";
import { WalletPickerModal } from "@/components/WalletButton";
import { shortAddress } from "@/lib/format";

interface WalletAuthCardProps {
  welcome: WelcomeMessage | null;
  verifiedWallet: string | null;
  inRunningGame?: boolean;
  onAuthWallet: (input: { wallet: string; signature: string; issuedAt: string }) => void;
  onClearWallet: () => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] as number);
  }
  return btoa(binary);
}

export function WalletAuthCard({
  welcome,
  verifiedWallet,
  inRunningGame = false,
  onAuthWallet,
  onClearWallet,
}: WalletAuthCardProps) {
  const { connected, publicKey, signMessage, disconnect, wallet } = useWallet();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  const activeAddress = connected && publicKey ? publicKey.toBase58() : null;
  const isVerifiedForActive = activeAddress !== null && verifiedWallet === activeAddress;

  // If the user switches accounts or disconnects in the browser while in the
  // lobby, clear the server-side wallet binding so the session stays accurate.
  useEffect(() => {
    if (inRunningGame || !welcome) return;
    if (verifiedWallet !== null && activeAddress !== verifiedWallet) {
      onClearWallet();
    }
  }, [activeAddress, verifiedWallet, inRunningGame, welcome, onClearWallet]);

  async function signIn(): Promise<void> {
    if (!welcome || !publicKey || !signMessage) {
      setSignError("This wallet adapter does not support off-chain message signing.");
      return;
    }

    setSigning(true);
    setSignError(null);
    try {
      const walletAddress = publicKey.toBase58();
      const issuedAt = new Date().toISOString();
      const challenge = formatWalletAuthMessage({
        projectName: PROJECT_NAME,
        cluster: SOLANA_CLUSTER,
        playerId: welcome.playerId,
        wallet: walletAddress,
        nonce: welcome.authNonce,
        issuedAt,
      });
      const signatureBytes = await signMessage(new TextEncoder().encode(challenge));
      const signature = bytesToBase64(signatureBytes);
      onAuthWallet({ wallet: walletAddress, signature, issuedAt });
    } catch (error) {
      setSignError(error instanceof Error ? error.message : "Message signing was cancelled.");
    } finally {
      setSigning(false);
    }
  }

  return (
    <section className="card p-5 space-y-3" aria-label="Solana devnet wallet sign-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="label">Solana sign-in · devnet only</p>
          <p className="mt-0.5 text-sm font-bold">
            {isVerifiedForActive
              ? "Wallet verified on server"
              : activeAddress
                ? "Sign message to verify wallet"
                : "Connect Phantom or Solflare"}
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${
            isVerifiedForActive
              ? "bg-accent-soft text-accent"
              : activeAddress
                ? "bg-warn-soft text-warn"
                : "border border-line bg-[#fafaf7] text-muted"
          }`}
        >
          {isVerifiedForActive ? "Verified · devnet" : activeAddress ? "Unsigned" : "Devnet only"}
        </span>
      </div>

      {!activeAddress ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-muted">
            Connect Phantom or Solflare on devnet and sign a one-time challenge message to tie your
            session to your wallet. No private keys on the server.
          </p>
          <button
            type="button"
            className="btn-ghost w-full text-xs"
            onClick={() => setPickerOpen(true)}
          >
            Connect Phantom / Solflare
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-[#fafaf7] px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted">{wallet?.adapter.name ?? "Wallet"}</span>
              <span className="num font-semibold text-ink">{shortAddress(activeAddress, 6)}</span>
            </div>
            {isVerifiedForActive && (
              <p className="mt-1 text-[11px] text-accent">
                Ed25519 signature verified by server. Your seat carries this devnet address.
              </p>
            )}
          </div>

          {!isVerifiedForActive && (
            <button
              type="button"
              className="btn-primary w-full text-xs"
              disabled={!welcome || !signMessage || signing}
              onClick={() => void signIn()}
            >
              {signing
                ? "Waiting for wallet signature…"
                : !welcome
                  ? "Connect to game server first"
                  : "Sign message to authenticate"}
            </button>
          )}

          {signError && (
            <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{signError}</p>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              className="text-muted underline hover:text-ink"
              onClick={() => setPickerOpen(true)}
            >
              Switch wallet
            </button>
            <button
              type="button"
              className="text-muted underline hover:text-ink"
              onClick={() => {
                if (!inRunningGame && verifiedWallet) onClearWallet();
                void disconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        </div>
      )}

      <WalletPickerModal open={pickerOpen} onClose={() => setPickerOpen(false)} />
    </section>
  );
}
