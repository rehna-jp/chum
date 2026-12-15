import type {
  CutMessage,
  GameOverMessage,
  PortfolioFill,
  PortfolioMark,
  PublicPriceMark,
  PublicRoomState,
  PublicRoomSummary,
  PublicRevealedPlayer,
  RiskReport,
  ServerErrorCode,
  ServerMessage,
  WelcomeMessage,
} from "@chum/protocol";

export interface RoomMarkPoint {
  round: number;
  scenarioTime: string;
  priceUsd: number;
  holding: boolean;
  markAgeMs: number;
}

export interface RoomFillEntry {
  round: number;
  fill: PortfolioFill;
}

export interface RoomEventEntry {
  id: string;
  kind: "info" | "cut" | "win" | "warn";
  text: string;
  serverTime: string;
}

export interface EliminatedRecord {
  round: number;
  player: PublicRevealedPlayer;
}

export interface RoomClientState {
  welcome: WelcomeMessage | null;
  verifiedWallet: string | null;
  rooms: PublicRoomSummary[];
  room: PublicRoomState | null;
  portfolio: PortfolioMark | null;
  markHistory: RoomMarkPoint[];
  fills: RoomFillEntry[];
  lastReceipt: RoomFillEntry | null;
  orderPending: boolean;
  orderError: { code: string; message: string } | null;
  cutHistory: CutMessage[];
  activeReveal: CutMessage | null;
  eliminatedByPlayerId: Record<string, EliminatedRecord>;
  gameOver: GameOverMessage | null;
  riskReport: RiskReport | null;
  events: RoomEventEntry[];
  serverError: { code: ServerErrorCode | string; message: string; requestType?: string } | null;
  clockOffsetMs: number;
}

export const INITIAL_ROOM_CLIENT_STATE: RoomClientState = {
  welcome: null,
  verifiedWallet: null,
  rooms: [],
  room: null,
  portfolio: null,
  markHistory: [],
  fills: [],
  lastReceipt: null,
  orderPending: false,
  orderError: null,
  cutHistory: [],
  activeReveal: null,
  eliminatedByPlayerId: {},
  gameOver: null,
  riskReport: null,
  events: [],
  serverError: null,
  clockOffsetMs: 0,
};

function appendMark(history: RoomMarkPoint[], round: number, mark: PublicPriceMark): RoomMarkPoint[] {
  if (history.some((point) => point.round === round)) return history;
  return [
    ...history,
    {
      round,
      scenarioTime: mark.scenarioTime,
      priceUsd: mark.priceUsd,
      holding: mark.holding,
      markAgeMs: mark.markAgeMs,
    },
  ].sort((a, b) => a.round - b.round);
}

function appendEvent(events: RoomEventEntry[], entry: RoomEventEntry): RoomEventEntry[] {
  return [entry, ...events].slice(0, 40);
}

function computeClockOffset(serverTime: string, nowMs: number, fallback: number): number {
  const parsed = Date.parse(serverTime);
  if (Number.isNaN(parsed)) return fallback;
  return parsed - nowMs;
}

export type RoomClientAction =
  | { type: "server_message"; message: ServerMessage; nowMs?: number }
  | { type: "order_submitted" }
  | { type: "dismiss_reveal" }
  | { type: "open_reveal"; cut: CutMessage }
  | { type: "clear_order_error" }
  | { type: "clear_error" }
  | { type: "left_room" }
  | { type: "reset" };

export function reduceRoomClientState(
  state: RoomClientState,
  action: RoomClientAction,
): RoomClientState {
  switch (action.type) {
    case "reset":
      return INITIAL_ROOM_CLIENT_STATE;

    case "left_room":
      return {
        ...INITIAL_ROOM_CLIENT_STATE,
        welcome: state.welcome,
        verifiedWallet: state.verifiedWallet,
        rooms: state.rooms,
        clockOffsetMs: state.clockOffsetMs,
      };

    case "order_submitted":
      return {
        ...state,
        orderPending: true,
        orderError: null,
      };

    case "dismiss_reveal":
      return {
        ...state,
        activeReveal: null,
      };

    case "open_reveal":
      return {
        ...state,
        activeReveal: action.cut,
      };

    case "clear_order_error":
      return {
        ...state,
        orderError: null,
      };

    case "clear_error":
      return {
        ...state,
        serverError: null,
      };

    case "server_message": {
      const { message, nowMs = Date.now() } = action;
      const clockOffsetMs =
        "serverTime" in message
          ? computeClockOffset(message.serverTime, nowMs, state.clockOffsetMs)
          : state.clockOffsetMs;

      switch (message.type) {
        case "welcome":
          return {
            ...state,
            welcome: message,
            verifiedWallet: null,
            serverError: null,
            clockOffsetMs,
          };

        case "wallet_authed":
          return {
            ...state,
            verifiedWallet: message.wallet,
            serverError: null,
            clockOffsetMs,
          };

        case "pong":
          return {
            ...state,
            clockOffsetMs,
          };

        case "room_list":
          return {
            ...state,
            rooms: message.rooms,
            clockOffsetMs,
          };

        case "room_state": {
          const sameRoom = state.room?.id === message.room.id;
          const nextRound = message.room.round;
          const baseMarks = sameRoom ? state.markHistory : [];
          const markHistory = nextRound
            ? appendMark(baseMarks, nextRound.round, nextRound.mark)
            : baseMarks;
          const portfolio = message.room.you?.portfolio ?? (sameRoom ? state.portfolio : null);
          const riskReport =
            message.room.you?.riskReport !== undefined
              ? message.room.you.riskReport
              : sameRoom
                ? state.riskReport
                : null;

          return {
            ...state,
            room: message.room,
            verifiedWallet:
              message.room.you?.wallet !== undefined
                ? message.room.you.wallet
                : state.verifiedWallet,
            portfolio,
            markHistory,
            fills: sameRoom ? state.fills : [],
            lastReceipt: sameRoom ? state.lastReceipt : null,
            orderPending: sameRoom ? state.orderPending : false,
            orderError: sameRoom ? state.orderError : null,
            cutHistory: sameRoom ? state.cutHistory : [],
            activeReveal: sameRoom ? state.activeReveal : null,
            eliminatedByPlayerId: sameRoom ? state.eliminatedByPlayerId : {},
            gameOver: sameRoom ? state.gameOver : null,
            riskReport,
            events: sameRoom ? state.events : [],
            serverError: null,
            clockOffsetMs,
          };
        }

        case "round_started": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const progress = Math.min(
            1,
            Math.max(0, (message.round - 1) / Math.max(1, message.totalRounds - 1)),
          );
          const nextRoundState = {
            round: message.round,
            totalRounds: message.totalRounds,
            roundEndsAt: message.roundEndsAt,
            nextCutRound: message.nextCutRound,
            progress,
            scenarioTime: message.mark.scenarioTime,
            mark: message.mark,
          };
          return {
            ...state,
            room: {
              ...state.room,
              status: "running",
              round: nextRoundState,
            },
            markHistory: appendMark(state.markHistory, message.round, message.mark),
            clockOffsetMs,
          };
        }

        case "portfolio": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const updatedRoom = state.room.you
            ? {
                ...state.room,
                you: {
                  ...state.room.you,
                  cashUsd: message.portfolio.cashUsd,
                  portfolio: message.portfolio,
                },
              }
            : state.room;
          return {
            ...state,
            room: updatedRoom,
            portfolio: message.portfolio,
            clockOffsetMs,
          };
        }

        case "order_ack": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const entry: RoomFillEntry = { round: message.round, fill: message.fill };
          const updatedRoom = state.room.you
            ? {
                ...state.room,
                you: {
                  ...state.room.you,
                  cashUsd: message.fill.cashAfterUsd,
                  fillCount: state.room.you.fillCount + 1,
                },
              }
            : state.room;
          return {
            ...state,
            room: updatedRoom,
            fills: [entry, ...state.fills],
            lastReceipt: entry,
            orderPending: false,
            orderError: null,
            clockOffsetMs,
          };
        }

        case "order_rejected":
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          return {
            ...state,
            orderPending: false,
            orderError: { code: message.code, message: message.message },
            clockOffsetMs,
          };

        case "cut": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const nextEliminated = { ...state.eliminatedByPlayerId };
          for (const revealed of message.revealed) {
            nextEliminated[revealed.playerId] = { round: message.round, player: revealed };
          }
          const names = message.revealed.map((player) => player.displayName).join(", ");
          const eventText =
            message.revealed.length > 0
              ? `Round ${message.round} cut: ${names} eliminated.`
              : `Round ${message.round} cut: survivor floor held (${message.standings.length} remain).`;
          return {
            ...state,
            cutHistory: [message, ...state.cutHistory],
            activeReveal: message.revealed.length > 0 ? message : state.activeReveal,
            eliminatedByPlayerId: nextEliminated,
            events: appendEvent(state.events, {
              id: `cut-${message.round}-${message.serverTime}`,
              kind: "cut",
              text: eventText,
              serverTime: message.serverTime,
            }),
            clockOffsetMs,
          };
        }

        case "game_over": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const winnerNames = message.winners.map((winner) => winner.displayName).join(", ");
          return {
            ...state,
            room: {
              ...state.room,
              status: "finished",
            },
            gameOver: message,
            events: appendEvent(state.events, {
              id: `gameover-${message.round}-${message.serverTime}`,
              kind: "win",
              text: winnerNames
                ? `Game over after ${message.roundsPlayed} rounds. Winners: ${winnerNames}.`
                : `Game over after ${message.roundsPlayed} rounds.`,
              serverTime: message.serverTime,
            }),
            clockOffsetMs,
          };
        }

        case "risk_report": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const updatedRoom = state.room.you
            ? {
                ...state.room,
                you: {
                  ...state.room.you,
                  riskReport: message.report,
                },
              }
            : state.room;
          return {
            ...state,
            room: updatedRoom,
            riskReport: message.report,
            clockOffsetMs,
          };
        }

        case "player_joined": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const exists = state.room.players.some((player) => player.id === message.player.id);
          const players = exists
            ? state.room.players.map((player) =>
                player.id === message.player.id ? message.player : player,
              )
            : [...state.room.players, message.player].sort((a, b) => a.joinIndex - b.joinIndex);
          return {
            ...state,
            room: {
              ...state.room,
              players,
            },
            events: appendEvent(state.events, {
              id: `join-${message.player.id}-${message.serverTime}`,
              kind: "info",
              text: `${message.player.displayName} joined the room.`,
              serverTime: message.serverTime,
            }),
            clockOffsetMs,
          };
        }

        case "player_left": {
          if (!state.room || state.room.id !== message.roomId) return { ...state, clockOffsetMs };
          const verb =
            message.reason === "forfeited"
              ? "forfeited"
              : message.reason === "disconnected"
                ? "disconnected"
                : "left the room";
          return {
            ...state,
            events: appendEvent(state.events, {
              id: `left-${message.playerId}-${message.serverTime}`,
              kind: "warn",
              text: `${message.displayName} ${verb}.`,
              serverTime: message.serverTime,
            }),
            clockOffsetMs,
          };
        }

        case "error":
          return {
            ...state,
            orderPending: false,
            serverError: {
              code: message.code,
              message: message.message,
              ...(message.requestType ? { requestType: message.requestType } : {}),
            },
            clockOffsetMs,
          };

        default:
          return state;
      }
    }
  }
}
