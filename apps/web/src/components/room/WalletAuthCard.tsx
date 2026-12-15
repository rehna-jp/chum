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
    <section className="card p-5 space-y-3" aria-label="Optional Solana devnet wallet sign-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="label">Optional · Solana Devnet</p>
          <p className="mt-0.5 text-sm font-bold text-ink">
            {isVerifiedForActive
              ? "Wallet verified on seat"
              : activeAddress
                ? "Sign challenge to verify"
                : "Connect Phantom / Solflare"}
          </p>
        </div>
        <span
          className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            isVerifiedForActive
              ? "bg-accent-soft text-accent"
              : activeAddress
                ? "bg-warn-soft text-warn"
                : "border border-line bg-surface text-muted"
          }`}
        >
          {isVerifiedForActive ? "Verified" : activeAddress ? "Unsigned" : "Optional"}
        </span>
      </div>

      {!activeAddress ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-muted">
            Playing works without a wallet. Optionally sign a free devnet challenge to display a
            verified address on your seat.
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
          <div className="panel-inset px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted">{wallet?.adapter.name ?? "Wallet"}</span>
              <span className="num font-semibold text-ink">{shortAddress(activeAddress, 6)}</span>
            </div>
            {isVerifiedForActive && (
              <p className="mt-1 text-[11px] text-accent">
                Ed25519 signature verified by server (devnet).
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
                  : "Sign message to verify"}
            </button>
          )}

          {signError && (
            <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              {signError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              className="text-muted underline hover:text-cyan"
              onClick={() => setPickerOpen(true)}
            >
              Switch wallet
            </button>
            <button
              type="button"
              className="text-muted underline hover:text-cyan"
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
