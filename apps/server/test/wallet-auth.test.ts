import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import { PROJECT_NAME } from "@chum/core";
import {
  SOLANA_CLUSTER,
  formatWalletAuthMessage,
  type ServerMessage,
} from "@chum/protocol";
import nacl from "tweetnacl";
import WebSocket from "ws";
import { GameServer } from "../src/server.js";
import { verifyWalletAuthSignature } from "../src/wallet-auth.js";

function signChallenge(keypair: Keypair, playerId: string, nonce: string, issuedAt: string): string {
  const challenge = formatWalletAuthMessage({
    projectName: PROJECT_NAME,
    cluster: SOLANA_CLUSTER,
    playerId,
    wallet: keypair.publicKey.toBase58(),
    nonce,
    issuedAt,
  });
  const sig = nacl.sign.detached(new TextEncoder().encode(challenge), keypair.secretKey);
  return Buffer.from(sig).toString("base64");
}

test("verifyWalletAuthSignature accepts a valid devnet challenge signature", () => {
  const kp = Keypair.generate();
  const issuedAt = "2026-12-14T04:00:00.000Z";
  const signature = signChallenge(kp, "player-1", "nonce-abc", issuedAt);

  const result = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-abc",
    wallet: kp.publicKey.toBase58(),
    signature,
    issuedAt,
    nowMs: Date.parse("2026-12-14T04:01:00.000Z"),
  });

  assert.deepEqual(result, { ok: true, wallet: kp.publicKey.toBase58() });
});

test("verifyWalletAuthSignature rejects wrong signer, wrong nonce, expired time, and bad inputs", () => {
  const kp = Keypair.generate();
  const other = Keypair.generate();
  const issuedAt = "2026-12-14T04:00:00.000Z";
  const nowMs = Date.parse("2026-12-14T04:01:00.000Z");

  // Signed by a different keypair.
  const wrongSignerSig = signChallenge(other, "player-1", "nonce-abc", issuedAt);
  const wrongSigner = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-abc",
    wallet: kp.publicKey.toBase58(),
    signature: wrongSignerSig,
    issuedAt,
    nowMs,
  });
  assert.equal(wrongSigner.ok, false);
  if (!wrongSigner.ok) assert.equal(wrongSigner.code, "AUTH_FAILED");

  // Signed against a stale/different nonce.
  const validSig = signChallenge(kp, "player-1", "nonce-abc", issuedAt);
  const wrongNonce = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-other",
    wallet: kp.publicKey.toBase58(),
    signature: validSig,
    issuedAt,
    nowMs,
  });
  assert.equal(wrongNonce.ok, false);
  if (!wrongNonce.ok) assert.equal(wrongNonce.code, "AUTH_FAILED");

  // Expired timestamp (> 10 minutes skew).
  const expired = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-abc",
    wallet: kp.publicKey.toBase58(),
    signature: validSig,
    issuedAt,
    nowMs: Date.parse("2026-12-14T04:20:00.000Z"),
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, "AUTH_FAILED");

  // Bad public key and short signature.
  const badKey = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-abc",
    wallet: "not-a-solana-key",
    signature: validSig,
    issuedAt,
    nowMs,
  });
  assert.equal(badKey.ok, false);
  if (!badKey.ok) assert.equal(badKey.code, "INVALID_FIELD");

  const shortSig = verifyWalletAuthSignature({
    playerId: "player-1",
    nonce: "nonce-abc",
    wallet: kp.publicKey.toBase58(),
    signature: Buffer.from([1, 2, 3]).toString("base64"),
    issuedAt,
    nowMs,
  });
  assert.equal(shortSig.ok, false);
  if (!shortSig.ok) assert.equal(shortSig.code, "INVALID_FIELD");
});

test("WebSocket auth_wallet ties the session and resumed seat to the verified devnet wallet", async () => {
  const server = new GameServer({ port: 0, minPlayers: 2, maxPlayers: 4, log: () => {} });
  const { url } = await server.listen();

  const connectClient = () =>
    new Promise<{ ws: WebSocket; messages: ServerMessage[] }>((resolve, reject) => {
      const ws = new WebSocket(url);
      const messages: ServerMessage[] = [];
      ws.on("message", (data) => {
        messages.push(JSON.parse(String(data)) as ServerMessage);
      });
      ws.once("open", () => resolve({ ws, messages }));
      ws.once("error", reject);
    });

  const waitFor = async <T extends ServerMessage["type"]>(
    messages: ServerMessage[],
    type: T,
    from = 0,
  ): Promise<Extract<ServerMessage, { type: T }>> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      for (let i = messages.length - 1; i >= from; i -= 1) {
        const msg = messages[i];
        if (msg && msg.type === type) return msg as Extract<ServerMessage, { type: T }>;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out waiting for ${type}`);
  };

  try {
    const c1 = await connectClient();
    const welcome = await waitFor(c1.messages, "welcome");
    assert.equal(welcome.solanaCluster, "devnet");
    assert.ok(welcome.authNonce.length >= 16);

    const kp = Keypair.generate();
    const wallet = kp.publicKey.toBase58();
    const issuedAt = new Date().toISOString();
    const signature = signChallenge(kp, welcome.playerId, welcome.authNonce, issuedAt);

    c1.ws.send(JSON.stringify({ type: "auth_wallet", wallet, signature, issuedAt }));
    const authed = await waitFor(c1.messages, "wallet_authed");
    assert.equal(authed.wallet, wallet);
    assert.equal(authed.cluster, "devnet");

    // Replaying the same signature fails because the server rotated authNonce.
    const errMark = c1.messages.length;
    c1.ws.send(JSON.stringify({ type: "auth_wallet", wallet, signature, issuedAt }));
    const replayErr = await waitFor(c1.messages, "error", errMark);
    assert.equal(replayErr.code, "AUTH_FAILED");

    // Create a room and verify the wallet is attached to both `you` and `players[0]`.
    c1.ws.send(
      JSON.stringify({
        type: "create_room",
        scenarioId: welcome.scenarios[0]!.id,
        displayName: "WalletUser",
      }),
    );
    const roomState = await waitFor(c1.messages, "room_state");
    assert.equal(roomState.room.you?.wallet, wallet);
    assert.equal(roomState.room.players[0]?.wallet, wallet);

    // Resume from a second socket and verify the seat keeps its verified wallet.
    const c2 = await connectClient();
    await waitFor(c2.messages, "welcome");
    c2.ws.send(
      JSON.stringify({
        type: "join_room",
        roomId: roomState.room.id,
        resume: { playerId: welcome.playerId, sessionToken: welcome.sessionToken },
      }),
    );
    const resumedState = await waitFor(c2.messages, "room_state");
    assert.equal(resumedState.room.you?.wallet, wallet);
    assert.equal(resumedState.room.players[0]?.wallet, wallet);

    c1.ws.close();
    c2.ws.close();
  } finally {
    await server.close();
  }
});
