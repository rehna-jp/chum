import { PublicKey } from "@solana/web3.js";
import { PROJECT_NAME } from "@chum/core";
import { SOLANA_CLUSTER, formatWalletAuthMessage, type ServerErrorCode } from "@chum/protocol";
import nacl from "tweetnacl";

/** Maximum allowed skew between client `issuedAt` and server clock (10 minutes). */
const MAX_AUTH_SKEW_MS = 10 * 60_000;

export interface VerifyWalletAuthInput {
  playerId: string;
  nonce: string;
  wallet: string;
  signature: string;
  issuedAt: string;
  nowMs?: number;
}

export type VerifyWalletAuthResult =
  | { ok: true; wallet: string }
  | { ok: false; code: Extract<ServerErrorCode, "INVALID_FIELD" | "AUTH_FAILED">; message: string };

/**
 * Verifies a Solana wallet signature over the canonical devnet challenge.
 * The server only ever receives the public key and detached signature — never
 * any private key or mnemonic.
 */
export function verifyWalletAuthSignature(input: VerifyWalletAuthInput): VerifyWalletAuthResult {
  let publicKey: PublicKey;
  try {
    publicKey = new PublicKey(input.wallet.trim());
  } catch {
    return {
      ok: false,
      code: "INVALID_FIELD",
      message: "wallet must be a valid Solana base58 public key.",
    };
  }

  const canonicalWallet = publicKey.toBase58();

  const issuedMs = Date.parse(input.issuedAt);
  if (Number.isNaN(issuedMs)) {
    return {
      ok: false,
      code: "INVALID_FIELD",
      message: "issuedAt must be a valid ISO timestamp.",
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  if (Math.abs(nowMs - issuedMs) > MAX_AUTH_SKEW_MS) {
    return {
      ok: false,
      code: "AUTH_FAILED",
      message: "Wallet challenge timestamp expired; please sign again.",
    };
  }

  let signatureBytes: Buffer;
  try {
    signatureBytes = Buffer.from(input.signature.trim(), "base64");
  } catch {
    return {
      ok: false,
      code: "INVALID_FIELD",
      message: "signature must be valid base64.",
    };
  }

  if (signatureBytes.length !== nacl.sign.signatureLength) {
    return {
      ok: false,
      code: "INVALID_FIELD",
      message: `signature must decode to ${nacl.sign.signatureLength} bytes.`,
    };
  }

  const challenge = formatWalletAuthMessage({
    projectName: PROJECT_NAME,
    cluster: SOLANA_CLUSTER,
    playerId: input.playerId,
    wallet: canonicalWallet,
    nonce: input.nonce,
    issuedAt: input.issuedAt,
  });

  const messageBytes = new TextEncoder().encode(challenge);
  const verified = nacl.sign.detached.verify(messageBytes, signatureBytes, publicKey.toBytes());

  if (!verified) {
    return {
      ok: false,
      code: "AUTH_FAILED",
      message: "Wallet signature verification failed.",
    };
  }

  return { ok: true, wallet: canonicalWallet };
}
