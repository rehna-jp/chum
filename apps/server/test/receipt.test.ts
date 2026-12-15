import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, type Connection, type Transaction } from "@solana/web3.js";
import type { StandingsReceiptInput } from "@chum/core";
import { MEMO_PROGRAM_ID } from "@chum/protocol";
import {
  buildStandingsDigest,
  createMemoReceiptWriter,
  resolveMemoSigner,
  unavailableMemoReceipt,
} from "../src/receipt.js";

function sampleInput(): StandingsReceiptInput {
  return {
    roomId: "AB12CD",
    scenarioId: "ponke-crash-2026-12-11",
    round: 38,
    totalRounds: 38,
    standings: [
      {
        playerId: "p1",
        displayName: "Ada",
        finalRank: 1,
        alive: true,
        eliminatedRound: null,
        equityUsd: 12_345.678901,
        pnlUsd: 2_345.678901,
        cashUsd: 500,
      },
      {
        playerId: "p2",
        displayName: "Bo",
        finalRank: 2,
        alive: false,
        eliminatedRound: 25,
        equityUsd: 9_000.1,
        pnlUsd: -999.9,
        cashUsd: 0,
      },
    ],
  };
}

test("the digest is sha256 over the canonical payload and the memo names room and hash", () => {
  const digest = buildStandingsDigest(sampleInput());
  assert.match(digest.standingsHash, /^[0-9a-f]{64}$/);
  assert.match(digest.memo, /^chum\/v1 room=AB12CD standings=sha256:[0-9a-f]{64} round=38\/38 players=2$/);
  assert.equal(digest.playerCount, 2);
  assert.equal(buildStandingsDigest(sampleInput()).standingsHash, digest.standingsHash);
});

test("resolveMemoSigner reads a keypair file and reports a missing signer without secrets", () => {
  const keypair = Keypair.generate();
  const env = {
    CHUM_MEMO_SECRET_KEY: JSON.stringify([...keypair.secretKey]),
  } as NodeJS.ProcessEnv;

  const resolved = resolveMemoSigner(env, "/nonexistent-home");
  assert.equal(resolved.ok, true);
  assert.equal(resolved.keypair?.publicKey.toBase58(), keypair.publicKey.toBase58());
  assert.equal(resolved.source, "CHUM_MEMO_SECRET_KEY");

  const missing = resolveMemoSigner({} as NodeJS.ProcessEnv, "/nonexistent-home");
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? "", /No devnet receipt signer/);
  assert.equal(missing.error?.includes(keypair.secretKey.toString()), false);
});

test("a disabled writer still returns a receipt-shaped payload with no signature", async () => {
  const writer = createMemoReceiptWriter({ keypair: null, log: () => {} });
  assert.equal(writer.enabled, false);

  const receipt = await writer.write(sampleInput());
  assert.equal(receipt.status, "unavailable");
  assert.equal(receipt.signature, null);
  assert.match(receipt.standingsHash, /^[0-9a-f]{64}$/);
  assert.match(receipt.memo, /room=AB12CD/);
  assert.match(receipt.error ?? "", /No devnet receipt signer/);
});

test("a funded writer builds the Memo instruction and returns the confirmed signature", async () => {
  const keypair = Keypair.generate();
  const submitted: Array<{ programId: string; data: string; feePayer: string }> = [];
  const fakeConnection = {
    getBalance: async () => 1_000_000_000,
  } as unknown as Connection;

  const writer = createMemoReceiptWriter({
    keypair,
    connection: fakeConnection,
    log: () => {},
    submit: async (transaction: Transaction, signer: Keypair) => {
      const instruction = transaction.instructions[0];
      assert.ok(instruction);
      submitted.push({
        programId: instruction.programId.toBase58(),
        data: Buffer.from(instruction.data).toString("utf8"),
        feePayer: signer.publicKey.toBase58(),
      });
      return "5".repeat(88);
    },
  });
  assert.equal(writer.enabled, true);
  assert.equal(writer.feePayer, keypair.publicKey.toBase58());

  const receipt = await writer.write(sampleInput());
  assert.equal(receipt.status, "sent");
  assert.equal(receipt.signature, "5".repeat(88));
  assert.equal(
    receipt.explorerUrl,
    `https://explorer.solana.com/tx/${"5".repeat(88)}?cluster=devnet`,
  );
  assert.equal(receipt.sentAt !== null, true);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0]?.programId, MEMO_PROGRAM_ID);
  assert.equal(submitted[0]?.data, receipt.memo);
  assert.equal(submitted[0]?.feePayer, keypair.publicKey.toBase58());
});

test("a broke signer reports why no memo was written instead of failing the room", async () => {
  const keypair = Keypair.generate();
  const writer = createMemoReceiptWriter({
    keypair,
    connection: { getBalance: async () => 0 } as unknown as Connection,
    log: () => {},
    submit: async () => {
      throw new Error("should not be called");
    },
  });
  const receipt = await writer.write(sampleInput());
  assert.equal(receipt.status, "unavailable");
  assert.equal(receipt.signature, null);
  assert.match(receipt.error ?? "", /0 devnet SOL/);
  assert.match(receipt.error ?? "", /faucet\.solana\.com/);
});

test("unavailableMemoReceipt keeps the hash and reason for an honest UI", () => {
  const receipt = unavailableMemoReceipt(sampleInput(), "not configured");
  assert.equal(receipt.status, "unavailable");
  assert.equal(receipt.signature, null);
  assert.equal(receipt.explorerUrl, null);
  assert.match(receipt.standingsHash, /^[0-9a-f]{64}$/);
  assert.equal(receipt.playerCount, 2);
  assert.equal(receipt.error, "not configured");
});
