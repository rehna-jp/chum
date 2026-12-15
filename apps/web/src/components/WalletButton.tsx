"use client";

import { useEffect, useState } from "react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { shortAddress } from "@/lib/format";

export function WalletPickerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { wallets, wallet, select, connect, disconnect, connected, publicKey, connecting } =
    useWallet();
  const [error, setError] = useState<string | null>(null);
  const [pendingSelect, setPendingSelect] = useState<WalletName | null>(null);

  useEffect(() => {
    if (!open) {
      setPendingSelect(null);
      return;
    }
    setError(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !pendingSelect) return;
    if (wallet?.adapter.name !== pendingSelect) return;
    setPendingSelect(null);
    void connect()
      .then(() => onClose())
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not connect wallet.");
      });
  }, [open, pendingSelect, wallet, connect, onClose]);

  if (!open) return null;

  function chooseWallet(name: WalletName): void {
    setError(null);
    if (wallet?.adapter.name === name) {
      void connect()
        .then(() => onClose())
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : "Could not connect wallet.");
        });
      return;
    }
    setPendingSelect(name);
    select(name);
  }

  // Prioritize Phantom and Solflare, then any other Wallet Standard adapters.
  const orderedWallets = [...wallets].sort((a, b) => {
    const rank = (name: string) =>
      name.toLowerCase().includes("phantom")
        ? 0
        : name.toLowerCase().includes("solflare")
          ? 1
          : 2;
    return rank(a.adapter.name) - rank(b.adapter.name);
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
    >
      <div className="card w-full max-w-md overflow-hidden shadow-xl">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-[#fafaf7] px-5 py-4">
          <div>
            <p className="label">Solana · devnet only</p>
            <h2 id="wallet-modal-title" className="mt-0.5 text-lg font-bold tracking-tight">
              Connect wallet
            </h2>
          </div>
          <button
            type="button"
            className="rounded-lg px-2 py-1 text-xs font-semibold text-muted hover:text-ink"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="space-y-4 p-5">
          {connected && publicKey && (
            <div className="rounded-xl border border-accent/30 bg-accent-soft/50 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-accent">
                  Connected ({wallet?.adapter.name ?? "Wallet"})
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-muted">
                  Devnet
                </span>
              </div>
              <p className="num mt-1 break-all font-medium text-ink">
                {publicKey.toBase58()}
              </p>
              <button
                type="button"
                className="btn-ghost mt-3 w-full py-1.5 text-xs"
                onClick={() => {
                  void disconnect().then(() => onClose());
                }}
              >
                Disconnect wallet
              </button>
            </div>
          )}

          <div className="space-y-2">
            {orderedWallets.map((entry) => {
              const ready = entry.readyState;
              const isInstalled =
                ready === WalletReadyState.Installed || ready === WalletReadyState.Loadable;
              const isSelected = wallet?.adapter.name === entry.adapter.name;
              return (
                <div
                  key={entry.adapter.name}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold">{entry.adapter.name}</p>
                    <p className="text-[11px] text-muted">
                      {isInstalled ? "Detected in browser" : "Not detected"}
                    </p>
                  </div>
                  {isInstalled ? (
                    <button
                      type="button"
                      disabled={connecting}
                      onClick={() => chooseWallet(entry.adapter.name)}
                      className="btn-primary px-3.5 py-1.5 text-xs"
                    >
                      {isSelected && connected ? "Connected" : "Connect"}
                    </button>
                  ) : (
                    <a
                      href={entry.adapter.url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-ghost px-3 py-1.5 text-xs"
                    >
                      Install ↗
                    </a>
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <p className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              {error}
            </p>
          )}

          <p className="text-[11px] leading-relaxed text-muted">
            Devnet only. Connecting lets you sign an off-chain message to verify wallet ownership
            with the server. No private keys leave your wallet, and no transactions or real funds
            are requested.
          </p>
        </div>
      </div>
    </div>
  );
}

export function WalletButton() {
  const { connected, publicKey } = useWallet();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-[#c9c9c4]"
      >
        <span
          className={`size-1.5 rounded-full ${connected ? "bg-accent" : "bg-muted"}`}
          aria-hidden
        />
        <span className="text-[10px] font-bold uppercase text-muted">Devnet</span>
        <span className="num">
          {connected && publicKey ? shortAddress(publicKey.toBase58(), 4) : "Connect wallet"}
        </span>
      </button>
      <WalletPickerModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
