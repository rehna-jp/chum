/**
 * Runtime validation for the wire protocol.
 *
 * Anything arriving from a socket is untrusted. The server never casts a
 * parsed JSON object to `ClientMessage`: it validates every field and returns a
 * normalised message or a specific error, so a malformed frame is rejected with
 * a readable reason instead of crashing a room.
 *
 * Server messages are validated more loosely (`decodeServerMessage`): the
 * server is the trusted party, and the bot only needs a guard so protocol drift
 * fails loudly rather than throwing on a missing field.
 */

import type { ClientMessage, ServerErrorCode, ServerMessage } from "./messages.js";

export const MAX_DISPLAY_NAME_LENGTH = 24;
/** Server-side cap on a single WebSocket frame. */
export const MAX_MESSAGE_BYTES = 16 * 1024;
/** Upper bound on a paper order notional; the position cap is the real limit. */
export const MAX_ORDER_SIZE_USD = 1_000_000_000;

export const CLIENT_MESSAGE_TYPES = [
  "ping",
  "list_rooms",
  "set_name",
  "auth_wallet",
  "clear_wallet",
  "create_room",
  "join_room",
  "leave_room",
  "start_game",
  "place_order",
] as const;

export const SERVER_MESSAGE_TYPES = [
  "welcome",
  "wallet_authed",
  "room_list",
  "room_state",
  "round_started",
  "live_mark",
  "live_status",
  "portfolio",
  "order_ack",
  "order_rejected",
  "cut",
  "game_over",
  "risk_report",
  "memo_receipt",
  "player_joined",
  "player_left",
  "error",
  "pong",
] as const;

export type ProtocolErrorCode = Extract<ServerErrorCode, "INVALID_MESSAGE" | "UNKNOWN_TYPE" | "INVALID_FIELD">;

export interface ProtocolError {
  code: ProtocolErrorCode;
  message: string;
}

export type ClientMessageParse =
  | { ok: true; message: ClientMessage }
  | { ok: false; error: ProtocolError };

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029]/g;

/** Trims, collapses whitespace and removes control characters. */
export function cleanDisplayName(value: string): string {
  return value.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

function invalid(code: ProtocolErrorCode, message: string): { ok: false; error: ProtocolError } {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  source: Record<string, unknown>,
  field: string,
  options: { min?: number; max?: number; trim?: boolean } = {},
): { ok: true; value: string } | { ok: false; error: ProtocolError } {
  const raw = source[field];
  if (typeof raw !== "string") return invalid("INVALID_FIELD", `${field} must be a string`);
  const value = options.trim === false ? raw : raw.trim();
  const min = options.min ?? 1;
  const max = options.max ?? 200;
  if (value.length < min) return invalid("INVALID_FIELD", `${field} must not be empty`);
  if (value.length > max) {
    return invalid("INVALID_FIELD", `${field} must be at most ${max} characters`);
  }
  return { ok: true, value };
}

function readOptionalName(
  source: Record<string, unknown>,
): { ok: true; value: string | undefined } | { ok: false; error: ProtocolError } {
  const raw = source["displayName"];
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== "string") return invalid("INVALID_FIELD", "displayName must be a string");
  const name = cleanDisplayName(raw);
  if (name.length === 0) return invalid("INVALID_FIELD", "displayName must not be empty");
  if (name.length > MAX_DISPLAY_NAME_LENGTH) {
    return invalid("INVALID_FIELD", `displayName must be at most ${MAX_DISPLAY_NAME_LENGTH} characters`);
  }
  return { ok: true, value: name };
}

function readOptionalInt(
  source: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
): { ok: true; value: number | undefined } | { ok: false; error: ProtocolError } {
  const raw = source[field];
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return invalid("INVALID_FIELD", `${field} must be an integer`);
  }
  if (raw < min || raw > max) {
    return invalid("INVALID_FIELD", `${field} must be between ${min} and ${max}`);
  }
  return { ok: true, value: raw };
}

/**
 * Validates one client frame. Unknown extra fields are ignored so a client can
 * add fields without a protocol bump; unknown `type` values are rejected.
 */
export function parseClientMessage(input: unknown): ClientMessageParse {
  if (!isRecord(input)) return invalid("INVALID_MESSAGE", "message must be a JSON object");
  const type = input["type"];
  if (typeof type !== "string") return invalid("INVALID_MESSAGE", "message.type must be a string");
  if (!(CLIENT_MESSAGE_TYPES as readonly string[]).includes(type)) {
    return invalid("UNKNOWN_TYPE", `unknown message type "${type.slice(0, 32)}"`);
  }

  switch (type) {
    case "ping":
      return { ok: true, message: { type: "ping" } };

    case "list_rooms":
      return { ok: true, message: { type: "list_rooms" } };

    case "leave_room":
      return { ok: true, message: { type: "leave_room" } };

    case "start_game":
      return { ok: true, message: { type: "start_game" } };

    case "set_name": {
      const name = readOptionalName(input);
      if (!name.ok) return name;
      if (name.value === undefined) {
        return invalid("INVALID_FIELD", "displayName is required for set_name");
      }
      return { ok: true, message: { type: "set_name", displayName: name.value } };
    }

    case "auth_wallet": {
      const wallet = readString(input, "wallet", { min: 32, max: 64 });
      if (!wallet.ok) return wallet;
      const signature = readString(input, "signature", { min: 16, max: 256 });
      if (!signature.ok) return signature;
      const issuedAt = readString(input, "issuedAt", { min: 10, max: 64 });
      if (!issuedAt.ok) return issuedAt;
      if (Number.isNaN(Date.parse(issuedAt.value))) {
        return invalid("INVALID_FIELD", "issuedAt must be an ISO timestamp");
      }
      return {
        ok: true,
        message: {
          type: "auth_wallet",
          wallet: wallet.value,
          signature: signature.value,
          issuedAt: issuedAt.value,
        },
      };
    }

    case "clear_wallet":
      return { ok: true, message: { type: "clear_wallet" } };

    case "create_room": {
      const rawMode = input["mode"];
      let mode: "replay" | "live" | undefined;
      if (rawMode !== undefined) {
        if (rawMode !== "replay" && rawMode !== "live") {
          return invalid("INVALID_FIELD", 'mode must be "replay" or "live"');
        }
        mode = rawMode;
      }

      const name = readOptionalName(input);
      if (!name.ok) return name;
      const maxPlayers = readOptionalInt(input, "maxPlayers", 2, 16);
      if (!maxPlayers.ok) return maxPlayers;

      if (mode === "live") {
        const mint = readString(input, "mint", { max: 80 });
        if (!mint.ok) return mint;
        return {
          ok: true,
          message: {
            type: "create_room",
            mode,
            mint: mint.value,
            ...(name.value === undefined ? {} : { displayName: name.value }),
            ...(maxPlayers.value === undefined ? {} : { maxPlayers: maxPlayers.value }),
          },
        };
      }

      const scenarioId = readString(input, "scenarioId", { max: 80 });
      if (!scenarioId.ok) return scenarioId;
      return {
        ok: true,
        message: {
          type: "create_room",
          ...(mode === undefined ? {} : { mode }),
          scenarioId: scenarioId.value,
          ...(name.value === undefined ? {} : { displayName: name.value }),
          ...(maxPlayers.value === undefined ? {} : { maxPlayers: maxPlayers.value }),
        },
      };
    }

    case "join_room": {
      const roomId = readString(input, "roomId", { max: 40 });
      if (!roomId.ok) return roomId;
      const name = readOptionalName(input);
      if (!name.ok) return name;

      let resume: { playerId: string; sessionToken: string } | undefined;
      const rawResume = input["resume"];
      if (rawResume !== undefined) {
        if (!isRecord(rawResume)) return invalid("INVALID_FIELD", "resume must be an object");
        const playerId = readString(rawResume, "playerId", { max: 80 });
        if (!playerId.ok) return playerId;
        const sessionToken = readString(rawResume, "sessionToken", { max: 200 });
        if (!sessionToken.ok) return sessionToken;
        resume = { playerId: playerId.value, sessionToken: sessionToken.value };
      }

      return {
        ok: true,
        message: {
          type: "join_room",
          roomId: roomId.value.toUpperCase(),
          ...(name.value === undefined ? {} : { displayName: name.value }),
          ...(resume === undefined ? {} : { resume }),
        },
      };
    }

    case "place_order": {
      const mint = readString(input, "mint", { max: 80 });
      if (!mint.ok) return mint;
      const side = input["side"];
      if (side !== "buy" && side !== "sell") {
        return invalid("INVALID_FIELD", 'side must be "buy" or "sell"');
      }
      const sizeUsd = input["sizeUsd"];
      if (typeof sizeUsd !== "number" || !Number.isFinite(sizeUsd)) {
        return invalid("INVALID_FIELD", "sizeUsd must be a finite number");
      }
      if (sizeUsd <= 0) return invalid("INVALID_FIELD", "sizeUsd must be greater than zero");
      if (sizeUsd > MAX_ORDER_SIZE_USD) {
        return invalid("INVALID_FIELD", `sizeUsd must be at most ${MAX_ORDER_SIZE_USD}`);
      }

      const rawClientId = input["clientOrderId"];
      if (rawClientId !== undefined && (typeof rawClientId !== "string" || rawClientId.length > 64)) {
        return invalid("INVALID_FIELD", "clientOrderId must be a string of at most 64 characters");
      }

      return {
        ok: true,
        message: {
          type: "place_order",
          mint: mint.value,
          side,
          sizeUsd,
          ...(rawClientId === undefined ? {} : { clientOrderId: rawClientId }),
        },
      };
    }

    default:
      return invalid("UNKNOWN_TYPE", `unknown message type "${type}"`);
  }
}

/** Parses raw frame text. Invalid JSON is a protocol error, not a crash. */
export function parseClientMessageJson(text: string): ClientMessageParse {
  if (text.length > MAX_MESSAGE_BYTES) {
    return invalid("INVALID_MESSAGE", `message exceeds ${MAX_MESSAGE_BYTES} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid("INVALID_MESSAGE", "message is not valid JSON");
  }
  return parseClientMessage(parsed);
}

/**
 * Decodes a server frame into `ServerMessage`, or null when it is not one.
 * Only the envelope is checked; the payload is trusted.
 */
export function decodeServerMessage(text: string): ServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const type = parsed["type"];
  if (typeof type !== "string") return null;
  if (!(SERVER_MESSAGE_TYPES as readonly string[]).includes(type)) return null;
  const roomId = parsed["roomId"];
  if (roomId !== undefined && typeof roomId !== "string") return null;
  return parsed as unknown as ServerMessage;
}

/** Convenience for the server: one JSON frame per message. */
export function encodeMessage(message: ClientMessage | ServerMessage): string {
  return JSON.stringify(message);
}
