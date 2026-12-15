"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  cleanDisplayName,
  MAX_DISPLAY_NAME_LENGTH,
  type PublicLiveMarket,
  type PublicRoomState,
  type PublicRoomSummary,
  type PublicScenarioSummary,
  type RoomMode,
  type WelcomeMessage,
} from "@chum/protocol";
import { Attribution } from "@/components/Attribution";
import {
  formatDateTime,
  formatPct,
  formatPctUnsigned,
  formatUsd,
  formatUsdCompact,
  shortAddress,
} from "@/lib/format";
import type { SocketStatus } from "@/lib/useRoomSocket";
import { WalletAuthCard } from "./WalletAuthCard";

interface LobbyBrowserProps {
  wsUrl: string;
  socketStatus: SocketStatus;
  connectionNote: string | null;
  welcome: WelcomeMessage | null;
  verifiedWallet: string | null;
  rooms: PublicRoomSummary[];
  initialScenarioId?: string;
  defaultName: string;
  onReconnect: (nextUrl?: string) => void;
  onRefreshRooms: () => void;
  onAuthWallet: (input: { wallet: string; signature: string; issuedAt: string }) => void;
  onClearWallet: () => void;
  onCreateRoom: (input: {
    mode?: RoomMode;
    scenarioId?: string;
    mint?: string;
    displayName?: string;
    maxPlayers?: number;
  }) => void;
  onJoinRoom: (roomId: string, displayName?: string) => void;
}

export function LobbyBrowser({
  wsUrl,
  socketStatus,
  connectionNote,
  welcome,
  verifiedWallet,
  rooms,
  initialScenarioId,
  defaultName,
  onReconnect,
  onRefreshRooms,
  onAuthWallet,
  onClearWallet,
  onCreateRoom,
  onJoinRoom,
}: LobbyBrowserProps) {
  const scenarios = welcome?.scenarios ?? [];
  const liveInfo = welcome?.live;
  const liveMarkets = liveInfo?.markets ?? [];
  const [mode, setMode] = useState<RoomMode>("replay");
  const [serverInput, setServerInput] = useState(wsUrl);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [displayName, setDisplayName] = useState(defaultName);
  const [selectedScenario, setSelectedScenario] = useState<string>(initialScenarioId ?? "");
  const [selectedMint, setSelectedMint] = useState<string>("");
  const [maxPlayers, setMaxPlayers] = useState<number>(8);
  const [joinCode, setJoinCode] = useState("");

  useEffect(() => {
    setServerInput(wsUrl);
  }, [wsUrl]);

  useEffect(() => {
    if (scenarios.length === 0) return;
    if (selectedScenario && scenarios.some((entry) => entry.id === selectedScenario)) return;
    const preferred =
      (initialScenarioId && scenarios.find((entry) => entry.id === initialScenarioId)?.id) ||
      scenarios[0]?.id ||
      "";
    setSelectedScenario(preferred);
  }, [scenarios, selectedScenario, initialScenarioId]);

  useEffect(() => {
    if (liveMarkets.length === 0) return;
    if (selectedMint && liveMarkets.some((entry) => entry.mint === selectedMint)) return;
    setSelectedMint(liveMarkets[0]?.mint ?? "");
  }, [liveMarkets, selectedMint]);

  useEffect(() => {
    if (!welcome) return;
    setMaxPlayers((current) =>
      Math.min(welcome.limits.maxPlayers, Math.max(welcome.limits.minPlayers, current)),
    );
  }, [welcome]);

  const cleanedName = cleanDisplayName(displayName).slice(0, MAX_DISPLAY_NAME_LENGTH);
  const minPlayers = welcome?.limits.minPlayers ?? 4;
  const maxPlayersLimit = welcome?.limits.maxPlayers ?? 16;
  const activeScenario: PublicScenarioSummary | undefined = scenarios.find(
    (entry) => entry.id === selectedScenario,
  );
  const activeLiveMarket: PublicLiveMarket | undefined = liveMarkets.find(
    (entry) => entry.mint === selectedMint,
  );
  const liveAvailable = Boolean(liveInfo?.enabled && liveMarkets.length > 0);

  const statusTone =
    socketStatus === "connected" && welcome
      ? "bg-accent-soft text-accent"
      : socketStatus === "connecting"
        ? "bg-warn-soft text-warn"
        : "bg-danger-soft text-danger";

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label">Paper-trading battle royale · multiplayer</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            Arena rooms
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Create or join a paper-trading room over WebSocket. Positions stay hidden until a cut,
            portfolios are marked to exit value, and Replay (cached CoinGecko candles) is the default
            with optional Live TWAP mode.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide ${statusTone}`}
          >
            <span
              className={`size-1.5 rounded-full ${
                socketStatus === "connected" && welcome
                  ? "bg-accent"
                  : socketStatus === "connecting"
                    ? "bg-warn"
                    : "bg-danger"
              }`}
              aria-hidden
            />
            {socketStatus === "connected" && welcome
              ? `Connected · v${welcome.protocolVersion}`
              : socketStatus === "connecting"
                ? "Connecting…"
                : "Offline"}
          </span>
          <button
            type="button"
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => setShowServerConfig((open) => !open)}
          >
            {showServerConfig ? "Hide server" : "Server URL"}
          </button>
        </div>
      </header>

      {(showServerConfig || socketStatus === "disconnected") && (
        <section className="card p-5" aria-label="Server connection">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="ws-url" className="label">
                Game server WebSocket URL
              </label>
              <input
                id="ws-url"
                value={serverInput}
                onChange={(event) => setServerInput(event.target.value)}
                className="num mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2 text-sm outline-none focus:border-accent"
                placeholder="ws://127.0.0.1:8787"
              />
            </div>
            <button
              type="button"
              className="btn-primary shrink-0"
              onClick={() => onReconnect(serverInput)}
            >
              {socketStatus === "connected" ? "Reconnect" : "Connect"}
            </button>
          </div>
          {connectionNote && (
            <p className="mt-3 text-xs font-medium text-danger">{connectionNote}</p>
          )}
          {socketStatus === "disconnected" && (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Start the local game server in a terminal with{" "}
              <code className="num rounded bg-paper px-1.5 py-0.5 text-ink">npm run dev:server</code>
              , then click Connect. No prices or rooms are simulated in the browser.
            </p>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start">
        <section className="card p-5 space-y-5" aria-label="Create a room">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="label">Host a table</p>
              <h2 className="mt-0.5 text-xl font-bold tracking-tight">
                {mode === "live" ? "Create Live TWAP room" : "Create Replay room"}
              </h2>
            </div>
            <Attribution />
          </div>

          <div
            className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-[#fafaf7] p-1"
            role="group"
            aria-label="Room mode"
          >
            <button
              type="button"
              aria-pressed={mode === "replay"}
              onClick={() => setMode("replay")}
              className={`rounded-lg px-3 py-2 text-left transition-colors ${
                mode === "replay"
                  ? "bg-white text-ink shadow-xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <span className="flex items-center justify-between gap-2 text-xs font-bold">
                <span>Replay</span>
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] uppercase text-accent">
                  Default
                </span>
              </span>
              <span className="mt-0.5 block text-[10px] text-muted">
                Offline deterministic 1m candles
              </span>
            </button>

            <button
              type="button"
              aria-pressed={mode === "live"}
              onClick={() => setMode("live")}
              className={`rounded-lg px-3 py-2 text-left transition-colors ${
                mode === "live"
                  ? "bg-white text-ink shadow-xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <span className="flex items-center justify-between gap-2 text-xs font-bold">
                <span>Live</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] uppercase ${
                    liveAvailable
                      ? liveInfo?.state === "degraded"
                        ? "bg-danger-soft text-danger"
                        : "bg-warn-soft text-warn"
                      : "bg-danger-soft text-danger"
                  }`}
                >
                  {!welcome
                    ? "Offline"
                    : liveAvailable
                      ? liveInfo?.state === "degraded"
                        ? "Degraded"
                        : "TWAP"
                      : "Unavailable"}
                </span>
              </span>
              <span className="mt-0.5 block text-[10px] text-muted">
                Polled Coingecko onchain prices
              </span>
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="player-name" className="label">
                Your display name
              </label>
              <input
                id="player-name"
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="e.g. Alice"
                className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2 text-sm outline-none focus:border-accent"
              />
              <p className="mt-1 text-[10px] text-muted">
                1–{MAX_DISPLAY_NAME_LENGTH} characters. Optional; duplicates are numbered.
              </p>
            </div>

            <div>
              <label htmlFor="max-players" className="label">
                Max players ({minPlayers}–{maxPlayersLimit})
              </label>
              <input
                id="max-players"
                type="number"
                min={minPlayers}
                max={maxPlayersLimit}
                value={maxPlayers}
                onChange={(event) => setMaxPlayers(Number(event.target.value))}
                className="num mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2 text-sm outline-none focus:border-accent"
              />
              <p className="mt-1 text-[10px] text-muted">
                Needs at least {minPlayers} players to start.
              </p>
            </div>
          </div>

          {mode === "replay" ? (
            <>
              <div>
                <p className="label mb-2">Choose scenario</p>
                {scenarios.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-[#fafaf7] px-4 py-6 text-center text-xs text-muted">
                    {socketStatus === "connected"
                      ? "Loading scenarios from server…"
                      : "Connect to the game server to load Replay scenarios."}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {scenarios.map((scenario) => {
                      const active = scenario.id === selectedScenario;
                      const badgeTone =
                        scenario.kind === "crash"
                          ? "bg-danger-soft text-danger"
                          : "bg-accent-soft text-accent";
                      return (
                        <button
                          key={scenario.id}
                          type="button"
                          onClick={() => setSelectedScenario(scenario.id)}
                          className={`rounded-xl border p-4 text-left transition-colors ${
                            active
                              ? "border-ink bg-[#fafaf7]"
                              : "border-line bg-white hover:border-[#c9c9c4]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${badgeTone}`}
                            >
                              {scenario.kind}
                            </span>
                            <span
                              className={`num text-xs font-bold ${
                                scenario.changePct >= 0 ? "text-accent" : "text-danger"
                              }`}
                            >
                              {formatPct(scenario.changePct)}
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-bold">{scenario.symbol}</p>
                          <p className="text-xs text-muted">{scenario.label}</p>
                          <p className="num mt-2 text-[10px] text-muted">
                            {scenario.candleCount.toLocaleString("en-US")} × 1m · fetched{" "}
                            {formatDateTime(scenario.fetchedAt)}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {activeScenario && (
                <div className="rounded-xl border border-line bg-[#fafaf7] px-4 py-3 text-xs leading-relaxed text-muted">
                  <p className="font-semibold text-ink">{activeScenario.context}</p>
                  <p className="mt-1 text-[11px]">{activeScenario.disclosure}</p>
                </div>
              )}

              <button
                type="button"
                className="btn-primary w-full"
                disabled={!welcome || !selectedScenario}
                onClick={() =>
                  onCreateRoom({
                    mode: "replay",
                    scenarioId: selectedScenario,
                    ...(cleanedName ? { displayName: cleanedName } : {}),
                    maxPlayers: Math.min(maxPlayersLimit, Math.max(minPlayers, maxPlayers || minPlayers)),
                  })
                }
              >
                Create Replay room
              </button>
            </>
          ) : (
            <>
              {!welcome ? (
                <div className="rounded-xl border border-dashed border-line bg-[#fafaf7] px-4 py-6 text-center text-xs text-muted">
                  Connect to the game server to check Live Coingecko feed status.
                </div>
              ) : !liveAvailable ? (
                <div className="space-y-3 rounded-xl border border-danger/25 bg-danger-soft px-4 py-4 text-xs text-danger">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">Live mode is unavailable</p>
                    <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold uppercase">
                      Fallback ready
                    </span>
                  </div>
                  <p className="leading-relaxed">
                    {liveInfo?.reason ??
                      "Live Coingecko price polling is not available on this server. No prices are fabricated."}
                  </p>
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    onClick={() => setMode("replay")}
                  >
                    Switch back to Replay (default)
                  </button>
                </div>
              ) : (
                <>
                  {liveInfo?.state === "degraded" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger">
                      <div>
                        <p className="font-bold">Live feed degraded (backing off)</p>
                        <p className="mt-0.5">
                          {liveInfo.lastError ?? liveInfo.reason ?? "Coingecko polling failed."}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost px-3 py-1.5 text-xs"
                        onClick={() => setMode("replay")}
                      >
                        Use Replay instead
                      </button>
                    </div>
                  )}

                  <div className="rounded-xl border border-line bg-[#fafaf7] px-4 py-3 text-[11px] text-muted">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        Poll {(liveInfo!.pollMs / 1000).toFixed(0)}s ·{" "}
                        {(liveInfo!.twapWindowMs / 1000).toFixed(0)}s TWAP (min{" "}
                        {liveInfo!.twapMinSamples} samples)
                      </span>
                      <span className="num uppercase">{liveInfo!.state.replace("_", " ")}</span>
                    </div>
                    <p className="mt-1">
                      Batched via <code className="num">{liveInfo!.endpoint}</code> with TTL caching
                      and exponential backoff. Marks use the minimum window reserve to resist
                      thin-pool spikes.
                    </p>
                  </div>

                  <div>
                    <p className="label mb-2">Choose admitted Solana token</p>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {liveMarkets.map((market) => {
                        const active = market.mint === selectedMint;
                        return (
                          <button
                            key={market.mint}
                            type="button"
                            onClick={() => setSelectedMint(market.mint)}
                            className={`rounded-xl border p-3.5 text-left transition-colors ${
                              active
                                ? "border-ink bg-[#fafaf7]"
                                : "border-line bg-white hover:border-[#c9c9c4]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold uppercase text-accent">
                                Admitted
                              </span>
                              <span className="num text-[11px] font-semibold text-muted">
                                {formatUsdCompact(market.liquidityUsd)} liq
                              </span>
                            </div>
                            <p className="mt-2 text-sm font-bold">{market.symbol}</p>
                            <p className="truncate text-xs text-muted">{market.name}</p>
                            <p className="num mt-1.5 text-[10px] text-muted">
                              {market.dexId ?? "solana"} · basket{" "}
                              {formatDateTime(market.basketFetchedAt)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {activeLiveMarket && (
                    <div className="rounded-xl border border-line bg-[#fafaf7] px-4 py-3 text-[11px] leading-relaxed text-muted">
                      {activeLiveMarket.disclosure}
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn-primary w-full"
                    disabled={!welcome || !selectedMint}
                    onClick={() =>
                      onCreateRoom({
                        mode: "live",
                        mint: selectedMint,
                        ...(cleanedName ? { displayName: cleanedName } : {}),
                        maxPlayers: Math.min(maxPlayersLimit, Math.max(minPlayers, maxPlayers || minPlayers)),
                      })
                    }
                  >
                    Create Live room
                  </button>
                </>
              )}
            </>
          )}
        </section>

        <div className="space-y-6">
          <WalletAuthCard
            welcome={welcome}
            verifiedWallet={verifiedWallet}
            onAuthWallet={onAuthWallet}
            onClearWallet={onClearWallet}
          />

          <section className="card p-5 space-y-3" aria-label="Join by room code">
            <p className="label">Join by code</p>
            <div className="flex gap-2">
              <input
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                placeholder="ROOM CODE (e.g. AB12CD)"
                maxLength={24}
                className="num flex-1 rounded-xl border border-line bg-white px-3.5 py-2 text-sm uppercase outline-none focus:border-accent"
              />
              <button
                type="button"
                className="btn-primary shrink-0"
                disabled={!welcome || joinCode.trim().length === 0}
                onClick={() =>
                  onJoinRoom(joinCode, cleanedName || undefined)
                }
              >
                Join
              </button>
            </div>
          </section>

          <section className="card overflow-hidden" aria-label="Open rooms">
            <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
              <div>
                <p className="label">Active rooms</p>
                <p className="text-xs text-muted">{rooms.length} room(s) on server</p>
              </div>
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 text-xs"
                disabled={!welcome}
                onClick={onRefreshRooms}
              >
                Refresh
              </button>
            </div>

            {rooms.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-muted">
                No rooms open right now. Create one on the left, or start bots with{" "}
                <code className="num rounded bg-paper px-1.5 py-0.5 text-ink">npm run bots</code>.
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {rooms.map((entry) => {
                  const joinable = entry.status === "lobby" && entry.playerCount < entry.maxPlayers;
                  return (
                    <li key={entry.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="num text-sm font-bold">{entry.id}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              entry.mode === "live"
                                ? "bg-warn-soft text-warn"
                                : "bg-accent-soft text-accent"
                            }`}
                          >
                            {entry.mode}
                          </span>
                          <span className="rounded-full border border-line bg-[#fafaf7] px-2 py-0.5 text-[10px] font-semibold uppercase text-muted">
                            {entry.status}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {entry.symbol} · {entry.scenarioLabel}
                        </p>
                        <p className="num mt-0.5 text-[11px] text-muted">
                          {entry.playerCount}/{entry.maxPlayers} players · round {entry.round}/
                          {entry.totalRounds}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost shrink-0 px-3 py-1.5 text-xs"
                        disabled={!welcome || !joinable}
                        onClick={() => onJoinRoom(entry.id, cleanedName || undefined)}
                      >
                        {joinable ? "Join" : entry.status === "lobby" ? "Full" : "In play"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <p className="text-xs text-muted">
            Want to preview slippage math first?{" "}
            <Link href="/#basket" className="link text-ink">
              Inspect the basket &amp; trade ticket
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  );
}

interface RoomWaitingLobbyProps {
  room: PublicRoomState;
  welcome: WelcomeMessage | null;
  verifiedWallet: string | null;
  defaultName: string;
  onSetName: (name: string) => void;
  onAuthWallet: (input: { wallet: string; signature: string; issuedAt: string }) => void;
  onClearWallet: () => void;
  onStartGame: () => void;
  onLeaveRoom: () => void;
}

export function RoomWaitingLobby({
  room,
  welcome,
  verifiedWallet,
  defaultName,
  onSetName,
  onAuthWallet,
  onClearWallet,
  onStartGame,
  onLeaveRoom,
}: RoomWaitingLobbyProps) {
  const viewerId = room.you?.playerId;
  const viewer = room.players.find((player) => player.id === viewerId);
  const isHost = viewerId !== undefined && viewerId === room.hostId;
  const [nameInput, setNameInput] = useState(viewer?.displayName ?? defaultName);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (viewer?.displayName) setNameInput(viewer.displayName);
  }, [viewer?.displayName]);

  const canStart = isHost && room.players.length >= room.minPlayers;
  const cleaned = cleanDisplayName(nameInput).slice(0, MAX_DISPLAY_NAME_LENGTH);

  function copyRoomCode(): void {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(room.id).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-warn">
              Waiting in lobby
            </span>
            <span className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
              {room.mode === "live" ? "Live · Coingecko TWAP" : `${room.scenario.kind} replay`}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">
              Room <span className="num">{room.id}</span>
            </h1>
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs"
              onClick={copyRoomCode}
            >
              {copied ? "Copied code" : "Copy code"}
            </button>
          </div>
          <p className="mt-1 text-sm text-muted">
            {room.scenario.label} · {room.token.symbol} / USD
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost" onClick={onLeaveRoom}>
            Leave room
          </button>
          {isHost && (
            <button
              type="button"
              className="btn-primary"
              disabled={!canStart}
              onClick={onStartGame}
            >
              Start game ({room.players.length}/{room.minPlayers}+)
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-warn/25 bg-warn-soft px-4 py-3 text-xs leading-relaxed text-warn">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold">Scenario disclosure</p>
          <Attribution />
        </div>
        <p className="mt-1">{room.scenario.disclosure}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
        <section className="card overflow-hidden" aria-label="Seated players">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <div>
              <p className="label">Players</p>
              <p className="mt-0.5 text-sm font-semibold">
                {room.players.length} of {room.maxPlayers} seated (min {room.minPlayers} to start)
              </p>
            </div>
            <span className="num text-xs text-muted">Paper bankroll {formatUsd(room.startingBankrollUsd, 0)}</span>
          </div>

          <ul className="divide-y divide-line">
            {room.players.map((player) => {
              const isYou = player.id === viewerId;
              return (
                <li key={player.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`size-2 rounded-full ${player.connected ? "bg-accent" : "bg-warn"}`}
                      aria-hidden
                    />
                    <span className="text-sm font-semibold">{player.displayName}</span>
                    {isYou && (
                      <span className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                        You
                      </span>
                    )}
                    {player.isHost && (
                      <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-accent">
                        Host
                      </span>
                    )}
                    {player.wallet && (
                      <span
                        className="num rounded border border-line bg-[#fafaf7] px-1.5 py-0.5 text-[10px] text-muted"
                        title={`Verified devnet wallet: ${player.wallet}`}
                      >
                        {shortAddress(player.wallet, 4)}
                      </span>
                    )}
                  </div>
                  <span className="num text-xs text-muted">Seat #{player.joinIndex + 1}</span>
                </li>
              );
            })}
          </ul>

          {room.players.length < room.minPlayers && (
            <div className="border-t border-line bg-[#fafaf7] px-5 py-3 text-xs text-muted">
              Waiting for {room.minPlayers - room.players.length} more player(s). To fill a local
              room with bots, run{" "}
              <code className="num rounded bg-white px-1.5 py-0.5 text-ink">
                npm run bots -- --room {room.id} --players {room.minPlayers - room.players.length}
              </code>
              .
            </div>
          )}
        </section>

        <div className="space-y-6">
          <WalletAuthCard
            welcome={welcome}
            verifiedWallet={verifiedWallet}
            onAuthWallet={onAuthWallet}
            onClearWallet={onClearWallet}
          />

          <section className="card p-5 space-y-3" aria-label="Display name">
            <p className="label">Your seat</p>
            <div className="flex gap-2">
              <input
                value={nameInput}
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                onChange={(event) => setNameInput(event.target.value)}
                className="flex-1 rounded-xl border border-line bg-white px-3.5 py-2 text-sm outline-none focus:border-accent"
                placeholder="Display name"
              />
              <button
                type="button"
                className="btn-ghost shrink-0"
                disabled={cleaned.length === 0 || cleaned === viewer?.displayName}
                onClick={() => onSetName(cleaned)}
              >
                Update
              </button>
            </div>
          </section>

          <section className="card p-5 space-y-3" aria-label="Room rules">
            <div className="flex items-center justify-between gap-2">
              <p className="label">Room rules</p>
              <Attribution />
            </div>
            <dl className="divide-y divide-line/70 text-xs">
              <div className="flex justify-between py-1.5">
                <dt className="text-muted">Starting bankroll</dt>
                <dd className="num font-semibold">{formatUsd(room.startingBankrollUsd, 0)} paper</dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-muted">Rounds</dt>
                <dd className="num font-semibold">
                  {room.totalRounds} × {(room.tickMs / 1000).toFixed(1)}s
                </dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-muted">Cuts</dt>
                <dd className="num font-semibold">
                  {room.cutCount} eliminated per cut · top {room.maxWinners} win
                </dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-muted">
                  {room.mode === "live" ? "Basket baseline liquidity" : "Pool liquidity snapshot"}
                </dt>
                <dd className="num font-semibold">{formatUsdCompact(room.token.liquidityUsd)}</dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-muted">Fee / max trade</dt>
                <dd className="num font-semibold">
                  {formatPctUnsigned(room.feeRate * 100, 2)} · 5% liquidity cap
                </dd>
              </div>
            </dl>
            <p className="text-[11px] leading-relaxed text-muted">
              Positions stay hidden from every other player until a cut removes you. Ranking uses
              exit value (what selling everything now would net after slippage and fees), never mid
              price.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
