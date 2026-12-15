/**
 * Devnet Memo receipt (spec 6.7).
 *
 * At game end the server writes one Solana Memo transaction on devnet:
 *
 *   chum/v1 room=<roomId> standings=sha256:<hash> round=<n>/<total> players=<n>
 *
 * The hash covers the canonical final standings from `@chum/core`, including
 * eliminated players and their frozen cut marks. The transaction is real: if
 * there is no funded signer or the RPC refuses, the server reports `failed` or
 * `unavailable` with the reason. It never invents a signature.
 *
 * Signer resolution, in order:
 *   1. `CHUM_MEMO_SECRET_KEY` — a 64-byte JSON array (never logged).
 *   2. `CHUM_MEMO_KEYPAIR` — path to a standard Solana keypair JSON file.
 *   3. `~/.config/solana/id.json` when present (the local Solana CLI key).
 *
 * RPC: `CHUM_MEMO_RPC_URL`, defaulting to the public devnet endpoint. Devnet
 * only: the memo program is deployed on every cluster, but this project never
 * writes to mainnet.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  buildMemoText,
  canonicalStandingsPayload,
  type StandingsReceiptInput,
} from "@chum/core";
import {
  MEMO_PROGRAM_ID,
  SOLANA_CLUSTER,
  devnetExplorerTxUrl,
  type MemoReceipt,
} from "@chum/protocol";

export const DEFAULT_DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const DEVNET_FAUCET_URL = "https://faucet.solana.com";

export interface StandingsDigest {
  standingsHash: string;
  memo: string;
  canonicalJson: string;
  playerCount: number;
}

/** sha256 over the canonical standings bytes, plus the exact memo text. */
export function buildStandingsDigest(input: StandingsReceiptInput): StandingsDigest {
  const canonicalJson = canonicalStandingsPayload(input);
  const standingsHash = createHash("sha256").update(canonicalJson, "utf8").digest("hex");
  return {
    canonicalJson,
    standingsHash,
    memo: buildMemoText({
      roomId: input.roomId,
      standingsHash,
      round: input.round,
      totalRounds: input.totalRounds,
      playerCount: input.standings.length,
    }),
    playerCount: input.standings.length,
  };
}

function receiptBase(input: StandingsReceiptInput, digest: StandingsDigest): Omit<MemoReceipt, "status"> {
  return {
    roomId: input.roomId,
    round: input.round,
    totalRounds: input.totalRounds,
    playerCount: digest.playerCount,
    cluster: SOLANA_CLUSTER,
    standingsHash: digest.standingsHash,
    memo: digest.memo,
    signature: null,
    explorerUrl: null,
    feePayer: null,
    programId: MEMO_PROGRAM_ID,
    sentAt: null,
    error: null,
  };
}

/**
 * An honest non-receipt: the payload and hash the server *would* have written,
 * with no signature. Used when the writer is disabled or the signer is broke.
 */
export function unavailableMemoReceipt(
  input: StandingsReceiptInput,
  reason: string,
  feePayer: string | null = null,
): MemoReceipt {
  const digest = buildStandingsDigest(input);
  return {
    ...receiptBase(input, digest),
    status: "unavailable",
    feePayer,
    error: reason,
  };
}

export interface StandingsReceiptWriter {
  /** False when no devnet signer could be resolved; the UI still gets a receipt. */
  readonly enabled: boolean;
  /** Public key that pays the fee, or null. */
  readonly feePayer: string | null;
  /** RPC host only (never a full URL with a potential API key). */
  readonly rpcHost: string | null;
  write(input: StandingsReceiptInput): Promise<MemoReceipt>;
}

interface SignerResolution {
  ok: boolean;
  keypair: Keypair | null;
  source: string | null;
  error: string | null;
}

function parseSecretKeyJson(text: string, label: string): Keypair {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 64 ||
    !parsed.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
  ) {
    throw new Error(`${label} must be a 64-byte JSON array`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(parsed as number[]));
}

/**
 * Resolves a devnet signer without ever printing key material. The error text
 * is safe to show: it names the missing setting, not a secret.
 */
export function resolveMemoSigner(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): SignerResolution {
  const explicitSecret = env["CHUM_MEMO_SECRET_KEY"]?.trim();
  if (explicitSecret !== undefined && explicitSecret.length > 0) {
    try {
      return {
        ok: true,
        keypair: parseSecretKeyJson(explicitSecret, "CHUM_MEMO_SECRET_KEY"),
        source: "CHUM_MEMO_SECRET_KEY",
        error: null,
      };
    } catch (error) {
      return {
        ok: false,
        keypair: null,
        source: null,
        error: `CHUM_MEMO_SECRET_KEY could not be read: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  const explicitPath = env["CHUM_MEMO_KEYPAIR"]?.trim();
  const fallbackPath = join(homeDir, ".config", "solana", "id.json");
  const path = explicitPath !== undefined && explicitPath.length > 0 ? explicitPath : fallbackPath;
  const label = explicitPath !== undefined && explicitPath.length > 0 ? "CHUM_MEMO_KEYPAIR" : fallbackPath;

  if (!existsSync(path)) {
    return {
      ok: false,
      keypair: null,
      source: null,
      error:
        "No devnet receipt signer. Set CHUM_MEMO_KEYPAIR to a Solana keypair JSON file " +
        "(or create ~/.config/solana/id.json), then fund it from https://faucet.solana.com.",
    };
  }

  try {
    const keypair = parseSecretKeyJson(readFileSync(path, "utf8"), label);
    return { ok: true, keypair, source: label, error: null };
  } catch (error) {
    return {
      ok: false,
      keypair: null,
      source: null,
      error: `${label} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function disabledWriter(reason: string, log: (line: string) => void): StandingsReceiptWriter {
  log(`[chum] memo receipts disabled: ${reason}`);
  return {
    enabled: false,
    feePayer: null,
    rpcHost: null,
    write: async (input: StandingsReceiptInput) => unavailableMemoReceipt(input, reason),
  };
}

export interface MemoReceiptWriterOptions {
  rpcUrl?: string;
  /** Injected signer (tests); pass null to force the disabled path. */
  keypair?: Keypair | null;
  connection?: Connection;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /** How long to wait for confirmation, in ms. Default 30s. */
  confirmationTimeoutMs?: number;
  /**
   * Injected transaction submitter for tests. Returns the signature; when set,
   * no network call is made beyond the balance check.
   */
  submit?: (transaction: Transaction, signer: Keypair) => Promise<string>;
}

/**
 * Builds the writer. Only ever signs on the configured devnet RPC; the writer
 * serializes writes so two rooms finishing together cannot race a blockhash.
 */
export function createMemoReceiptWriter(
  options: MemoReceiptWriterOptions = {},
): StandingsReceiptWriter {
  const log = options.log ?? (() => {});
  const env = options.env ?? process.env;
  const switchValue = env["CHUM_MEMO_RECEIPTS"]?.trim().toLowerCase();
  if (switchValue === "off" || switchValue === "false" || switchValue === "0") {
    return disabledWriter("Memo receipts are disabled by CHUM_MEMO_RECEIPTS.", log);
  }

  const rawRpcUrl =
    options.rpcUrl ?? env["CHUM_MEMO_RPC_URL"] ?? DEFAULT_DEVNET_RPC_URL;

  let rpcUrl: URL;
  try {
    rpcUrl = new URL(rawRpcUrl);
  } catch {
    return disabledWriter(`CHUM_MEMO_RPC_URL is not a valid URL.`, log);
  }
  if (rpcUrl.protocol !== "http:" && rpcUrl.protocol !== "https:") {
    return disabledWriter(`CHUM_MEMO_RPC_URL must be an http(s) URL.`, log);
  }

  const resolved: SignerResolution =
    options.keypair === undefined
      ? resolveMemoSigner(env)
      : options.keypair === null
        ? { ok: false, keypair: null, source: null, error: "No devnet receipt signer was provided." }
        : { ok: true, keypair: options.keypair, source: "injected", error: null };

  const resolvedKeypair = resolved.keypair;
  if (!resolved.ok || resolvedKeypair === null) {
    return disabledWriter(resolved.error ?? "No devnet receipt signer was provided.", log);
  }
  const signer: Keypair = resolvedKeypair;

  const connection =
    options.connection ??
    new Connection(rpcUrl.toString(), {
      commitment: "confirmed",
      confirmTransactionInitialTimeout: options.confirmationTimeoutMs ?? 30_000,
    });
  const feePayer = signer.publicKey.toBase58();

  log(`[chum] memo receipts enabled on ${rpcUrl.host} as ${feePayer} (${resolved.source ?? "signer"})`);

  let tail: Promise<unknown> = Promise.resolve();

  async function send(input: StandingsReceiptInput): Promise<MemoReceipt> {
    const digest = buildStandingsDigest(input);
    const base = receiptBase(input, digest);
    try {
      const balance = await connection.getBalance(signer.publicKey, "confirmed");
      if (balance <= 0) {
        return {
          ...base,
          status: "unavailable",
          feePayer,
          error:
            `The receipt wallet ${feePayer} has 0 devnet SOL, so no memo was written. ` +
            `Fund it at ${DEVNET_FAUCET_URL}.`,
        };
      }

      const transaction = new Transaction().add(
        new TransactionInstruction({
          programId: new PublicKey(MEMO_PROGRAM_ID),
          keys: [],
          data: Buffer.from(digest.memo, "utf8"),
        }),
      );
      transaction.feePayer = signer.publicKey;

      const signature = options.submit
        ? await options.submit(transaction, signer)
        : await sendAndConfirmTransaction(connection, transaction, [signer], {
            commitment: "confirmed",
            maxRetries: 3,
          });

      return {
        ...base,
        status: "sent",
        signature,
        explorerUrl: devnetExplorerTxUrl(signature),
        feePayer,
        sentAt: new Date().toISOString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`[chum] memo receipt for room ${input.roomId} failed: ${message}`);
      return {
        ...base,
        status: "failed",
        feePayer,
        error: message.slice(0, 500),
      };
    }
  }

  return {
    enabled: true,
    feePayer,
    rpcHost: rpcUrl.host,
    write(input: StandingsReceiptInput): Promise<MemoReceipt> {
      const task = tail.then(
        () => send(input),
        () => send(input),
      );
      tail = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
  };
}
