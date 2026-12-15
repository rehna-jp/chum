/**
 * Canonical Solana wallet sign-in challenge (devnet only).
 *
 * Both the browser (before calling `wallet.signMessage`) and the server (before
 * calling `nacl.sign.detached.verify`) construct the exact same UTF-8 string
 * from this function so a signature can never fail due to formatting drift.
 */

export const SOLANA_CLUSTER = "devnet" as const;
export type SolanaCluster = typeof SOLANA_CLUSTER;

export interface WalletAuthChallengeInput {
  projectName: string;
  cluster: SolanaCluster;
  playerId: string;
  wallet: string;
  nonce: string;
  issuedAt: string;
}

export function formatWalletAuthMessage(input: WalletAuthChallengeInput): string {
  return [
    `${input.projectName} (${input.cluster}) — Sign in to verify wallet ownership.`,
    "Paper-trading arena only. No funds or transactions are requested.",
    `Wallet: ${input.wallet}`,
    `Session: ${input.playerId}`,
    `Nonce: ${input.nonce}`,
    `Issued: ${input.issuedAt}`,
  ].join("\n");
}
