/**
 * Protocol validation. The server treats every frame as untrusted, so these
 * cover the cases a client can actually get wrong: unknown types, missing
 * fields, NaN sizes and oversized names.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLIENT_MESSAGE_TYPES,
  PROTOCOL_VERSION,
  SOLANA_CLUSTER,
  cleanDisplayName,
  decodeServerMessage,
  encodeMessage,
  formatWalletAuthMessage,
  isPrivateServerMessage,
  parseClientMessage,
  parseClientMessageJson,
  type ClientMessage,
  type ServerMessage,
} from "../src/index.js";

function ok(input: unknown): ClientMessage {
  const result = parseClientMessage(input);
  assert.equal(result.ok, true, `expected a valid message: ${JSON.stringify(input)}`);
  return result.ok ? result.message : ({} as ClientMessage);
}

function rejected(input: unknown): { code: string; message: string } {
  const result = parseClientMessage(input);
  assert.equal(result.ok, false, `expected a rejection: ${JSON.stringify(input)}`);
  return result.ok ? { code: "", message: "" } : result.error;
}

test("every documented client message type parses", () => {
  assert.deepEqual(ok({ type: "ping" }), { type: "ping" });
  assert.deepEqual(ok({ type: "list_rooms" }), { type: "list_rooms" });
  assert.deepEqual(ok({ type: "leave_room" }), { type: "leave_room" });
  assert.deepEqual(ok({ type: "start_game" }), { type: "start_game" });

  const create = ok({
    type: "create_room",
    scenarioId: "ponke-crash-2026-12-11",
    displayName: "  Ada  ",
    maxPlayers: 8,
  });
  assert.deepEqual(create, {
    type: "create_room",
    scenarioId: "ponke-crash-2026-12-11",
    displayName: "Ada",
    maxPlayers: 8,
  });

  const createLive = ok({
    type: "create_room",
    mode: "live",
    mint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    displayName: "Ada",
    maxPlayers: 6,
  });
  assert.deepEqual(createLive, {
    type: "create_room",
    mode: "live",
    mint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    displayName: "Ada",
    maxPlayers: 6,
  });

  const join = ok({ type: "join_room", roomId: "ab12cd34", displayName: "Bo" });
  assert.equal(join.type === "join_room" && join.roomId, "AB12CD34", "room ids are normalised to upper case");

  const order = ok({
    type: "place_order",
    mint: "5z3EqYQo9HiCEs3R84RCDMu2n7anpDMxRhdK8PSWmrRC",
    side: "buy",
    sizeUsd: 1000,
    clientOrderId: "order-1",
  });
  assert.equal(order.type === "place_order" && order.sizeUsd, 1000);

  const auth = ok({
    type: "auth_wallet",
    wallet: "11111111111111111111111111111111",
    signature: "AAAAAAAAAAAAAAAAAAAAAA==",
    issuedAt: "2026-12-14T04:00:00.000Z",
  });
  assert.equal(auth.type, "auth_wallet");
  assert.deepEqual(ok({ type: "clear_wallet" }), { type: "clear_wallet" });

  assert.equal(CLIENT_MESSAGE_TYPES.length, 10);
});

test("auth_wallet rejects invalid fields and formats canonical devnet challenge", () => {
  assert.equal(rejected({ type: "auth_wallet", wallet: "short", signature: "abc", issuedAt: "2026-12-14T00:00:00Z" }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "auth_wallet", wallet: "11111111111111111111111111111111", signature: "A".repeat(20), issuedAt: "not-a-date" }).code, "INVALID_FIELD");
  const challenge = formatWalletAuthMessage({
    projectName: "Chum",
    cluster: SOLANA_CLUSTER,
    playerId: "p1",
    wallet: "11111111111111111111111111111111",
    nonce: "nonce123",
    issuedAt: "2026-12-14T04:00:00.000Z",
  });
  assert.match(challenge, /Chum \(devnet\)/);
  assert.match(challenge, /Nonce: nonce123/);
});

test("unknown types and non-objects are rejected with a readable reason", () => {
  assert.equal(rejected({ type: "drop_table" }).code, "UNKNOWN_TYPE");
  assert.equal(rejected("ping").code, "INVALID_MESSAGE");
  assert.equal(rejected(null).code, "INVALID_MESSAGE");
  assert.equal(rejected([]).code, "INVALID_MESSAGE");
  assert.equal(rejected({}).code, "INVALID_MESSAGE");
  assert.match(rejected({ type: "drop_table" }).message, /drop_table/);
});

test("order fields are validated, not cast", () => {
  const mint = "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk";

  assert.equal(rejected({ type: "place_order", mint, side: "hold", sizeUsd: 10 }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: -1 }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: 0 }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: Number.NaN }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: Number.POSITIVE_INFINITY }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: 1e12 }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", side: "buy", sizeUsd: 10 }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "place_order", mint, side: "buy", sizeUsd: "10" }).code, "INVALID_FIELD");
  assert.equal(
    rejected({ type: "place_order", mint, side: "buy", sizeUsd: 10, clientOrderId: 42 }).code,
    "INVALID_FIELD",
  );
});

test("display names are cleaned and length-limited", () => {
  assert.equal(cleanDisplayName("  Ada\u0000  Lovelace  "), "Ada Lovelace");
  assert.equal(cleanDisplayName("a\u200bb"), "a b");

  const long = "x".repeat(25);
  assert.equal(rejected({ type: "set_name", displayName: long }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "set_name", displayName: "   " }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "set_name" }).code, "INVALID_FIELD");

  const named = ok({ type: "set_name", displayName: "Ada" });
  assert.deepEqual(named, { type: "set_name", displayName: "Ada" });
});

test("room ids and resume tokens are required together", () => {
  assert.equal(rejected({ type: "join_room" }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "join_room", roomId: "" }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "join_room", roomId: "AB12", resume: "yes" }).code, "INVALID_FIELD");
  assert.equal(rejected({ type: "join_room", roomId: "AB12", resume: { playerId: "p1" } }).code, "INVALID_FIELD");

  const resumed = ok({
    type: "join_room",
    roomId: "ab12",
    resume: { playerId: "p1", sessionToken: "tok" },
  });
  assert.equal(resumed.type === "join_room" && resumed.resume?.sessionToken, "tok");
});

test("create_room clamps maxPlayers to the spec's 2..16 range and validates mode", () => {
  assert.equal(
    rejected({ type: "create_room", scenarioId: "s", maxPlayers: 1 }).code,
    "INVALID_FIELD",
  );
  assert.equal(
    rejected({ type: "create_room", scenarioId: "s", maxPlayers: 17 }).code,
    "INVALID_FIELD",
  );
  assert.equal(
    rejected({ type: "create_room", scenarioId: "s", maxPlayers: 4.5 }).code,
    "INVALID_FIELD",
  );
  assert.equal(
    rejected({ type: "create_room", mode: "paper", scenarioId: "s" }).code,
    "INVALID_FIELD",
  );
  assert.equal(
    rejected({ type: "create_room", mode: "live", scenarioId: "s" }).code,
    "INVALID_FIELD",
  );
});

test("malformed JSON and oversized frames are protocol errors, not crashes", () => {
  assert.equal(parseClientMessageJson("{not json").ok, false);
  const oversize = JSON.stringify({ type: "ping", padding: "x".repeat(20_000) });
  const result = parseClientMessageJson(oversize);
  assert.equal(result.ok, false);
  const code = result.ok ? "" : result.error.code;
  assert.equal(code, "INVALID_MESSAGE");
});

test("server frames decode only when they carry a known type", () => {
  const message: ServerMessage = { type: "pong", serverTime: new Date().toISOString() };
  assert.deepEqual(decodeServerMessage(encodeMessage(message)), message);

  assert.equal(decodeServerMessage("not json"), null);
  assert.equal(decodeServerMessage(JSON.stringify({ type: "nope" })), null);
  assert.equal(decodeServerMessage(JSON.stringify({ type: "pong", roomId: 5 })), null);
  assert.equal(PROTOCOL_VERSION, 1);
});

test("private message types are identifiable so routing can be asserted", () => {
  assert.equal(isPrivateServerMessage({ type: "room_state" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "portfolio" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "order_ack" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "order_rejected" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "wallet_authed" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "risk_report" } as ServerMessage), true);
  assert.equal(isPrivateServerMessage({ type: "round_started" } as ServerMessage), false);
  assert.equal(isPrivateServerMessage({ type: "live_mark" } as ServerMessage), false);
  assert.equal(isPrivateServerMessage({ type: "live_status" } as ServerMessage), false);
  assert.equal(isPrivateServerMessage({ type: "cut" } as ServerMessage), false);
});
