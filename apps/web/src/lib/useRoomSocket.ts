"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  decodeServerMessage,
  encodeMessage,
  type ClientMessage,
  type CutMessage,
  type RoomMode,
  type TradeSide,
} from "@chum/protocol";
import { INITIAL_ROOM_CLIENT_STATE, reduceRoomClientState } from "./room-state";

export type SocketStatus = "connecting" | "connected" | "disconnected";

interface StoredResume {
  wsUrl: string;
  roomId: string;
  playerId: string;
  sessionToken: string;
}

const STORAGE_KEY = "chum.room.resume.v1";
const NAME_STORAGE_KEY = "chum.player.name.v1";

function loadStoredResume(): StoredResume | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredResume>;
    if (
      typeof parsed.wsUrl === "string" &&
      typeof parsed.roomId === "string" &&
      typeof parsed.playerId === "string" &&
      typeof parsed.sessionToken === "string"
    ) {
      return parsed as StoredResume;
    }
  } catch {
    return null;
  }
  return null;
}

function saveStoredResume(resume: StoredResume | null): void {
  if (typeof window === "undefined") return;
  try {
    if (resume === null) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(resume));
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

export function loadSavedDisplayName(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(NAME_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveDisplayName(name: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Ignore storage errors.
  }
}

export function useRoomSocket(initialUrl: string, initialRoomParam?: string) {
  const [wsUrl, setWsUrl] = useState(initialUrl);
  const [status, setStatus] = useState<SocketStatus>("connecting");
  const [connectionNote, setConnectionNote] = useState<string | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [state, dispatch] = useReducer(reduceRoomClientState, INITIAL_ROOM_CLIENT_STATE);

  const socketRef = useRef<WebSocket | null>(null);
  const resumeTriedRef = useRef(false);
  const autoJoinedParamRef = useRef(false);
  const activeUrlRef = useRef(wsUrl);
  activeUrlRef.current = wsUrl;

  const send = useCallback((message: ClientMessage): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setConnectionNote("Not connected to the game server yet.");
      return false;
    }
    socket.send(encodeMessage(message));
    return true;
  }, []);

  useEffect(() => {
    setStatus("connecting");
    setConnectionNote(null);
    resumeTriedRef.current = false;

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch (error) {
      setStatus("disconnected");
      setConnectionNote(error instanceof Error ? error.message : "Invalid WebSocket URL.");
      return;
    }

    socketRef.current = socket;

    socket.addEventListener("open", () => {
      if (socketRef.current !== socket) return;
      setStatus("connected");
      setConnectionNote(null);
    });

    socket.addEventListener("message", (event) => {
      if (socketRef.current !== socket || typeof event.data !== "string") return;
      const decoded = decodeServerMessage(event.data);
      if (!decoded) return;
      dispatch({ type: "server_message", message: decoded });

      if (decoded.type === "welcome") {
        socket.send(encodeMessage({ type: "list_rooms" }));

        const stored = loadStoredResume();
        if (stored && stored.wsUrl === activeUrlRef.current && !resumeTriedRef.current) {
          resumeTriedRef.current = true;
          socket.send(
            encodeMessage({
              type: "join_room",
              roomId: stored.roomId,
              resume: { playerId: stored.playerId, sessionToken: stored.sessionToken },
            }),
          );
        } else if (initialRoomParam && !autoJoinedParamRef.current) {
          autoJoinedParamRef.current = true;
          const savedName = loadSavedDisplayName().trim();
          socket.send(
            encodeMessage({
              type: "join_room",
              roomId: initialRoomParam.toUpperCase(),
              ...(savedName ? { displayName: savedName } : {}),
            }),
          );
        }
      }

      if (decoded.type === "error") {
        if (
          decoded.requestType === "join_room" &&
          (decoded.code === "ROOM_NOT_FOUND" || decoded.code === "INVALID_FIELD")
        ) {
          saveStoredResume(null);
        }
      }
    });

    socket.addEventListener("close", (event) => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      setStatus("disconnected");
      if (event.code === 4001) {
        saveStoredResume(null);
        setConnectionNote("This seat was resumed from another tab or connection (code 4001).");
      } else if (event.reason) {
        setConnectionNote(`Disconnected (${event.reason}).`);
      } else {
        setConnectionNote(`Connection closed (code ${event.code || 1006}).`);
      }
    });

    socket.addEventListener("error", () => {
      if (socketRef.current !== socket) return;
      setConnectionNote("Could not reach the WebSocket server.");
    });

    return () => {
      if (socketRef.current === socket) socketRef.current = null;
      socket.close();
    };
  }, [wsUrl, connectAttempt, initialRoomParam]);

  // Persist resume token whenever we are seated in a room.
  useEffect(() => {
    const room = state.room;
    const welcome = state.welcome;
    if (!room || !welcome || !room.you) return;
    saveStoredResume({
      wsUrl,
      roomId: room.id,
      playerId: room.you.playerId,
      sessionToken: welcome.sessionToken,
    });
  }, [wsUrl, state.room, state.welcome]);

  // Periodic room list refresh while in lobby browser.
  useEffect(() => {
    if (status !== "connected" || !state.welcome || state.room) return;
    const timer = window.setInterval(() => {
      send({ type: "list_rooms" });
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [status, state.welcome, state.room, send]);

  const reconnect = useCallback((nextUrl?: string) => {
    dispatch({ type: "reset" });
    if (nextUrl && nextUrl.trim() !== wsUrl) {
      setWsUrl(nextUrl.trim());
    } else {
      setConnectAttempt((count) => count + 1);
    }
  }, [wsUrl]);

  const refreshRooms = useCallback(() => send({ type: "list_rooms" }), [send]);

  const createRoom = useCallback(
    (input: {
      mode?: RoomMode;
      scenarioId?: string;
      mint?: string;
      displayName?: string;
      maxPlayers?: number;
    }) => {
      if (input.displayName) saveDisplayName(input.displayName);
      if (input.mode === "live") {
        return send({
          type: "create_room",
          mode: "live",
          mint: input.mint ?? "",
          ...(input.displayName ? { displayName: input.displayName } : {}),
          ...(input.maxPlayers !== undefined ? { maxPlayers: input.maxPlayers } : {}),
        });
      }
      return send({
        type: "create_room",
        scenarioId: input.scenarioId ?? "",
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.maxPlayers !== undefined ? { maxPlayers: input.maxPlayers } : {}),
      });
    },
    [send],
  );

  const joinRoom = useCallback(
    (roomId: string, displayName?: string) => {
      if (displayName) saveDisplayName(displayName);
      return send({
        type: "join_room",
        roomId: roomId.trim().toUpperCase(),
        ...(displayName ? { displayName } : {}),
      });
    },
    [send],
  );

  const leaveRoom = useCallback(() => {
    saveStoredResume(null);
    send({ type: "leave_room" });
    dispatch({ type: "left_room" });
    send({ type: "list_rooms" });
  }, [send]);

  const setName = useCallback(
    (displayName: string) => {
      saveDisplayName(displayName);
      return send({ type: "set_name", displayName });
    },
    [send],
  );

  const authWallet = useCallback(
    (input: { wallet: string; signature: string; issuedAt: string }) =>
      send({
        type: "auth_wallet",
        wallet: input.wallet,
        signature: input.signature,
        issuedAt: input.issuedAt,
      }),
    [send],
  );

  const clearWallet = useCallback(() => send({ type: "clear_wallet" }), [send]);

  const startGame = useCallback(() => send({ type: "start_game" }), [send]);

  const placeOrder = useCallback(
    (input: { mint: string; side: TradeSide; sizeUsd: number }) => {
      dispatch({ type: "order_submitted" });
      const clientOrderId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const sent = send({
        type: "place_order",
        mint: input.mint,
        side: input.side,
        sizeUsd: input.sizeUsd,
        clientOrderId,
      });
      if (!sent) {
        dispatch({ type: "clear_order_error" });
      }
      return sent;
    },
    [send],
  );

  const dismissReveal = useCallback(() => dispatch({ type: "dismiss_reveal" }), []);
  const openReveal = useCallback((cut: CutMessage) => dispatch({ type: "open_reveal", cut }), []);
  const clearOrderError = useCallback(() => dispatch({ type: "clear_order_error" }), []);
  const clearError = useCallback(() => dispatch({ type: "clear_error" }), []);

  return {
    wsUrl,
    status,
    connectionNote,
    state,
    reconnect,
    refreshRooms,
    createRoom,
    joinRoom,
    leaveRoom,
    setName,
    authWallet,
    clearWallet,
    startGame,
    placeOrder,
    dismissReveal,
    openReveal,
    clearOrderError,
    clearError,
  };
}
