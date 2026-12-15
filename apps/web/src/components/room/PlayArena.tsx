"use client";

import { useEffect, useState } from "react";
import { loadSavedDisplayName, useRoomSocket } from "@/lib/useRoomSocket";
import { EliminationRevealModal } from "./EliminationRevealModal";
import { LeaderboardPanel } from "./LeaderboardPanel";
import { LobbyBrowser, RoomWaitingLobby } from "./LobbyView";
import { PortfolioPanel } from "./PortfolioPanel";
import { RoomChart } from "./RoomChart";
import { RoomTradeTicket } from "./RoomTradeTicket";
import { RoundCountdown } from "./RoundCountdown";
import { WinnerScreen } from "./WinnerScreen";

interface PlayArenaProps {
  defaultWsUrl: string;
  initialScenarioId?: string;
  initialRoomId?: string;
}

export function PlayArena({
  defaultWsUrl,
  initialScenarioId,
  initialRoomId,
}: PlayArenaProps) {
  const [savedName, setSavedName] = useState("");
  useEffect(() => {
    setSavedName(loadSavedDisplayName());
  }, []);

  const {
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
  } = useRoomSocket(defaultWsUrl, initialRoomId);

  const {
    welcome,
    verifiedWallet,
    rooms,
    room,
    portfolio,
    markHistory,
    fills,
    lastReceipt,
    orderPending,
    orderError,
    cutHistory,
    activeReveal,
    eliminatedByPlayerId,
    gameOver,
    memoReceipt,
    riskReport,
    events,
    serverError,
    clockOffsetMs,
  } = state;

  const errorBanner = serverError ? (
    <div
      className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger"
      role="alert"
    >
      <div>
        <span className="font-bold">{serverError.code}: </span>
        <span>{serverError.message}</span>
      </div>
      <button
        type="button"
        className="font-semibold underline"
        onClick={clearError}
      >
        Dismiss
      </button>
    </div>
  ) : null;

  if (!room) {
    return (
      <div>
        {errorBanner}
        <LobbyBrowser
          wsUrl={wsUrl}
          socketStatus={status}
          connectionNote={connectionNote}
          welcome={welcome}
          verifiedWallet={verifiedWallet}
          rooms={rooms}
          initialScenarioId={initialScenarioId}
          defaultName={savedName}
          onReconnect={reconnect}
          onRefreshRooms={refreshRooms}
          onAuthWallet={authWallet}
          onClearWallet={clearWallet}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
        />
      </div>
    );
  }

  if (room.status === "lobby") {
    return (
      <div>
        {errorBanner}
        <RoomWaitingLobby
          room={room}
          welcome={welcome}
          verifiedWallet={verifiedWallet}
          defaultName={savedName}
          onSetName={setName}
          onAuthWallet={authWallet}
          onClearWallet={clearWallet}
          onStartGame={startGame}
          onLeaveRoom={leaveRoom}
        />
      </div>
    );
  }

  const viewerId = room.you?.playerId;
  const viewerEliminated =
    viewerId !== undefined ? eliminatedByPlayerId[viewerId] : undefined;

  if (room.status === "finished" && gameOver) {
    return (
      <div>
        {errorBanner}
        <WinnerScreen
          room={room}
          gameOver={gameOver}
          portfolio={portfolio}
          memoReceipt={memoReceipt}
          riskReport={riskReport}
          fills={fills}
          cutHistory={cutHistory}
          eliminatedByPlayerId={eliminatedByPlayerId}
          onOpenReveal={openReveal}
          onLeaveToLobby={leaveRoom}
        />
        {activeReveal && (
          <EliminationRevealModal
            cut={activeReveal}
            symbol={room.token.symbol}
            viewerId={viewerId}
            onDismiss={dismissReveal}
          />
        )}
      </div>
    );
  }

  const activeRound = room.round;

  return (
    <div className="space-y-6">
      {errorBanner}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="num rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-bold">
              Room {room.id}
            </span>
            <span className="text-xs font-semibold text-muted">{room.scenario.label}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {status !== "connected" && (
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs text-danger"
              onClick={() => reconnect()}
            >
              Reconnect
            </button>
          )}
          <button
            type="button"
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={leaveRoom}
          >
            {room.you?.alive ? "Forfeit & leave" : "Leave room"}
          </button>
        </div>
      </div>

      <RoundCountdown room={room} clockOffsetMs={clockOffsetMs} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start">
        <div className="space-y-6">
          <RoomChart
            mode={room.mode}
            symbol={room.token.symbol}
            marks={markHistory}
            currentMark={activeRound?.mark ?? null}
            fills={fills}
            cutRounds={room.cutRounds}
            liquidityUsd={room.token.liquidityUsd}
            liquidityFetchedAt={room.token.liquidityFetchedAt}
          />

          <PortfolioPanel
            symbol={room.token.symbol}
            portfolio={portfolio}
            cashUsd={room.you?.cashUsd ?? room.startingBankrollUsd}
            startingBankrollUsd={room.startingBankrollUsd}
            alive={room.you?.alive ?? false}
            eliminatedRound={viewerEliminated?.round ?? null}
          />

          <LeaderboardPanel
            room={room}
            portfolio={portfolio}
            cutHistory={cutHistory}
            eliminatedByPlayerId={eliminatedByPlayerId}
            onOpenReveal={openReveal}
          />
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20">
          {activeRound && (
            <RoomTradeTicket
              mode={room.mode}
              token={room.token}
              mark={activeRound.mark}
              round={activeRound.round}
              feeRate={room.feeRate}
              cashUsd={room.you?.cashUsd ?? 0}
              portfolio={portfolio}
              alive={room.you?.alive ?? false}
              orderPending={orderPending}
              orderError={orderError}
              lastReceipt={lastReceipt}
              fills={fills}
              onPlaceOrder={placeOrder}
              onClearOrderError={clearOrderError}
            />
          )}

          {events.length > 0 && (
            <section className="card overflow-hidden" aria-label="Room feed">
              <div className="border-b border-line px-5 py-3">
                <p className="label">Room feed</p>
              </div>
              <ul className="max-h-44 divide-y divide-line overflow-y-auto px-5 py-1 text-[11px]">
                {events.map((event) => (
                  <li
                    key={event.id}
                    className={`py-2 ${
                      event.kind === "cut"
                        ? "font-semibold text-danger"
                        : event.kind === "win"
                          ? "font-semibold text-accent"
                          : "text-muted"
                    }`}
                  >
                    {event.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {activeReveal && (
        <EliminationRevealModal
          cut={activeReveal}
          symbol={room.token.symbol}
          viewerId={viewerId}
          onDismiss={dismissReveal}
        />
      )}
    </div>
  );
}
