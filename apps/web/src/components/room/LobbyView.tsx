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
  const [copiedCmd, setCopiedCmd] = useState(false);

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
      ? "border-accent/30 bg-accent-soft text-accent"
      : socketStatus === "connecting"
        ? "border-warn/30 bg-warn-soft text-warn"
        : "border-danger/30 bg-danger-soft text-danger";

  function copyCommand(cmd: string): void {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(cmd).then(() => {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    });
  }

  return (
    <div className="space-y-6">
      {/* Top Arena Lobby Header */}
      <header className="card p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-cyan/30 bg-cyan-soft px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-cyan">
                Multiplayer Lobby
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusTone}`}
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
                  ? `Server online · v${welcome.protocolVersion}`
                  : socketStatus === "connecting"
                    ? "Connecting…"
                    : "Server offline"}
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Enter a paper-trading room
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-sm">
              Start with <span className="font-semibold text-ink">$10,000 paper cash</span>.
              Trades stay hidden until elimination cuts, where everyone is ranked on{" "}
              <span className="font-semibold text-cyan">exit value after slippage</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Attribution />
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs"
              onClick={() => setShowServerConfig((open) => !open)}
            >
              {showServerConfig ? "Hide server URL" : "Server URL"}
            </button>
          </div>
        </div>
      </header>

      {(showServerConfig || socketStatus === "disconnected") && (
        <section className="card border-warn/35 p-5" aria-label="Server connection">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="ws-url" className="label">
                Game server WebSocket URL
              </label>
              <input
                id="ws-url"
                value={serverInput}
                onChange={(event) => setServerInput(event.target.value)}
                className="num mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-xs text-ink outline-none focus:border-cyan"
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
            <p className="mt-2.5 text-xs font-medium text-danger">{connectionNote}</p>
          )}
          {socketStatus === "disconnected" && (
            <div className="panel-inset mt-3 flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1 text-xs text-muted">
                <p className="font-semibold text-ink">
                  Local WebSocket game server is not running yet.
                </p>
                <p>
                  Run <code className="num rounded bg-card px-1.5 py-0.5 text-cyan">npm run dev:server</code>{" "}
                  in a terminal, then click Connect — or practice offline on token charts.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 text-xs"
                  onClick={() => copyCommand("npm run dev:server")}
                >
                  {copiedCmd ? "Copied command" : "Copy command"}
                </button>
                <Link href="/#basket" className="btn-ghost px-3 py-1.5 text-xs">
                  Practice offline →
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start">
        {/* Left: Create Room */}
        <section className="card p-5 space-y-5" aria-label="Create a room">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
            <div>
              <p className="label text-cyan">Option A · Host a new table</p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-ink">
                {mode === "live" ? "Create Live TWAP room" : "Create Replay room"}
              </h2>
            </div>
            <Attribution />
          </div>

          {/* Step 1: Mode */}
          <div>
            <p className="label mb-2">1 · Choose market feed</p>
            <div
              className="grid grid-cols-1 gap-2 rounded-lg border border-line bg-surface p-1 sm:grid-cols-2"
              role="group"
              aria-label="Room mode"
            >
              <button
                type="button"
                aria-pressed={mode === "replay"}
                onClick={() => setMode("replay")}
                className={`rounded-md px-3.5 py-2.5 text-left transition-colors ${
                  mode === "replay"
                    ? "bg-card text-ink ring-1 ring-cyan/50"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span>Replay (1m Candles)</span>
                  <span className="rounded bg-accent-soft px-2 py-0.5 text-[10px] uppercase text-accent">
                    Default
                  </span>
                </span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  Fast 5s rounds · Works offline &amp; deterministic
                </span>
              </button>

              <button
                type="button"
                aria-pressed={mode === "live"}
                onClick={() => setMode("live")}
                className={`rounded-md px-3.5 py-2.5 text-left transition-colors ${
                  mode === "live"
                    ? "bg-card text-ink ring-1 ring-cyan/50"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span>Live (CoinGecko TWAP)</span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] uppercase ${
                      liveAvailable
                        ? liveInfo?.state === "degraded"
                          ? "bg-danger-soft text-danger"
                          : "bg-cyan-soft text-cyan"
                        : "bg-danger-soft text-danger"
                    }`}
                  >
                    {!welcome
                      ? "Offline"
                      : liveAvailable
                        ? liveInfo?.state === "degraded"
                          ? "Degraded"
                          : "Polled"
                        : "Unavailable"}
                  </span>
                </span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  Real-time polled prices · 15s TWAP marks
                </span>
              </button>
            </div>
          </div>

          {/* Step 2: Market */}
          {mode === "replay" ? (
            <div>
              <p className="label mb-2">2 · Choose historical scenario</p>
              {scenarios.length === 0 ? (
                <div className="panel-inset border-dashed px-4 py-6 text-center text-xs text-muted">
                  {socketStatus === "connected"
                    ? "Loading scenarios from server…"
                    : "Connect to the game server above to load Replay scenarios."}
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {scenarios.map((scenario) => {
                    const active = scenario.id === selectedScenario;
                    const isCrash = scenario.kind === "crash";
                    return (
                      <button
                        key={scenario.id}
                        type="button"
                        onClick={() => setSelectedScenario(scenario.id)}
                        className={`rounded-lg border p-3.5 text-left transition-colors ${
                          active
                            ? "border-cyan bg-surface"
                            : "border-line bg-paper/60 hover:border-line-strong hover:bg-surface/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                              isCrash
                                ? "bg-danger-soft text-danger"
                                : "bg-accent-soft text-accent"
                            }`}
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
                        <p className="mt-2 text-sm font-bold text-ink">{scenario.symbol}</p>
                        <p className="text-xs text-muted">{scenario.label}</p>
                        <p className="num mt-1.5 text-[10px] text-subtle">
                          {scenario.candleCount.toLocaleString("en-US")} × 1m ·{" "}
                          {formatDateTime(scenario.fetchedAt)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeScenario && (
                <div className="panel-inset mt-3 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                  <p className="font-semibold text-ink">{activeScenario.context}</p>
                  <p className="mt-1 text-[11px] text-subtle">{activeScenario.disclosure}</p>
                </div>
              )}
            </div>
          ) : (
            <div>
              <p className="label mb-2">2 · Choose admitted Solana token</p>
              {!welcome ? (
                <div className="panel-inset border-dashed px-4 py-6 text-center text-xs text-muted">
                  Connect to the game server to check Live CoinGecko feed status.
                </div>
              ) : !liveAvailable ? (
                <div className="space-y-3 rounded-lg border border-danger/30 bg-danger-soft px-4 py-4 text-xs text-danger">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">Live mode is unavailable</p>
                    <span className="rounded bg-card px-2 py-0.5 text-[10px] font-bold uppercase text-ink">
                      Replay ready
                    </span>
                  </div>
                  <p className="leading-relaxed">
                    {liveInfo?.reason ??
                      "Live CoinGecko price polling is unavailable on this server. No prices are fabricated."}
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
                <div className="space-y-3">
                  {liveInfo?.state === "degraded" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger">
                      <div>
                        <p className="font-bold">Live feed degraded (backing off)</p>
                        <p className="mt-0.5">
                          {liveInfo.lastError ?? liveInfo.reason ?? "CoinGecko polling failed."}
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

                  <div className="panel-inset px-3.5 py-2.5 text-[11px] text-muted">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        Poll {(liveInfo!.pollMs / 1000).toFixed(0)}s ·{" "}
                        {(liveInfo!.twapWindowMs / 1000).toFixed(0)}s TWAP (min{" "}
                        {liveInfo!.twapMinSamples} obs)
                      </span>
                      <span className="num uppercase text-cyan">
                        {liveInfo!.state.replace("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1 text-subtle">
                      Batched via <code className="num text-muted">{liveInfo!.endpoint}</code> with
                      TTL caching and exponential backoff. Uses minimum window reserve.
                    </p>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {liveMarkets.map((market) => {
                      const active = market.mint === selectedMint;
                      return (
                        <button
                          key={market.mint}
                          type="button"
                          onClick={() => setSelectedMint(market.mint)}
                          className={`rounded-lg border p-3.5 text-left transition-colors ${
                            active
                              ? "border-cyan bg-surface"
                              : "border-line bg-paper/60 hover:border-line-strong hover:bg-surface/60"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded bg-accent-soft px-2 py-0.5 text-[10px] font-bold uppercase text-accent">
                              Admitted
                            </span>
                            <span className="num text-[11px] font-semibold text-muted">
                              {formatUsdCompact(market.liquidityUsd)} depth
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-bold text-ink">{market.symbol}</p>
                          <p className="truncate text-xs text-muted">{market.name}</p>
                          <p className="num mt-1 text-[10px] text-subtle">
                            {market.dexId ?? "solana"} · {formatDateTime(market.basketFetchedAt)}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {activeLiveMarket && (
                    <div className="panel-inset px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
                      {activeLiveMarket.disclosure}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Step 3: Seat details & Launch */}
          <div className="space-y-4 border-t border-line pt-4">
            <p className="label">3 · Your table settings</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="player-name" className="label">
                  Display name
                </label>
                <input
                  id="player-name"
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="e.g. Alice"
                  className="mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-subtle outline-none focus:border-cyan"
                />
              </div>

              <div>
                <label htmlFor="max-players" className="label">
                  Table size ({minPlayers}–{maxPlayersLimit} seats)
                </label>
                <input
                  id="max-players"
                  type="number"
                  min={minPlayers}
                  max={maxPlayersLimit}
                  value={maxPlayers}
                  onChange={(event) => setMaxPlayers(Number(event.target.value))}
                  className="num mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm text-ink outline-none focus:border-cyan"
                />
              </div>
            </div>

            {mode === "replay" ? (
              <button
                type="button"
                className="btn-primary w-full py-2.5 text-sm"
                disabled={!welcome || !selectedScenario}
                onClick={() =>
                  onCreateRoom({
                    mode: "replay",
                    scenarioId: selectedScenario,
                    ...(cleanedName ? { displayName: cleanedName } : {}),
                    maxPlayers: Math.min(
                      maxPlayersLimit,
                      Math.max(minPlayers, maxPlayers || minPlayers),
                    ),
                  })
                }
              >
                Create Replay room →
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary w-full py-2.5 text-sm"
                disabled={!welcome || !liveAvailable || !selectedMint}
                onClick={() =>
                  onCreateRoom({
                    mode: "live",
                    mint: selectedMint,
                    ...(cleanedName ? { displayName: cleanedName } : {}),
                    maxPlayers: Math.min(
                      maxPlayersLimit,
                      Math.max(minPlayers, maxPlayers || minPlayers),
                    ),
                  })
                }
              >
                Create Live TWAP room →
              </button>
            )}
          </div>
        </section>

        {/* Right: Join Room + Optional Wallet */}
        <div className="space-y-5">
          <section className="card p-5 space-y-3" aria-label="Join by room code">
            <p className="label text-cyan">Option B · Join by code</p>
            <div className="flex gap-2">
              <input
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                placeholder="ROOM CODE (e.g. AB12CD)"
                maxLength={24}
                className="num flex-1 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm uppercase text-ink placeholder:text-subtle outline-none focus:border-cyan"
              />
              <button
                type="button"
                className="btn-primary shrink-0"
                disabled={!welcome || joinCode.trim().length === 0}
                onClick={() => onJoinRoom(joinCode, cleanedName || undefined)}
              >
                Join
              </button>
            </div>
          </section>

          <section className="card overflow-hidden" aria-label="Open rooms">
            <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-5 py-3.5">
              <div>
                <p className="label">Open tables</p>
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
              <div className="px-5 py-7 text-center text-xs text-muted">
                <p className="font-semibold text-ink">No open rooms right now</p>
                <p className="mt-1">
                  Create a room on the left, or launch bot opponents with{" "}
                  <code className="num rounded bg-surface px-1.5 py-0.5 text-cyan">
                    npm run bots
                  </code>
                  .
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {rooms.map((entry) => {
                  const joinable = entry.status === "lobby" && entry.playerCount < entry.maxPlayers;
                  return (
                    <li key={entry.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="num text-sm font-bold text-ink">{entry.id}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              entry.mode === "live"
                                ? "bg-cyan-soft text-cyan"
                                : "bg-accent-soft text-accent"
                            }`}
                          >
                            {entry.mode}
                          </span>
                          <span className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted">
                            {entry.status}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {entry.symbol} · {entry.scenarioLabel}
                        </p>
                        <p className="num mt-0.5 text-[10px] text-subtle">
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

          <WalletAuthCard
            welcome={welcome}
            verifiedWallet={verifiedWallet}
            onAuthWallet={onAuthWallet}
            onClearWallet={onClearWallet}
          />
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
    <div className="space-y-5">
      <header className="card p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-warn/30 bg-warn-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-warn">
                Waiting in lobby
              </span>
              <span className="rounded-md border border-cyan/30 bg-cyan-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan">
                {room.mode === "live" ? "Live · CoinGecko TWAP" : `${room.scenario.kind} replay`}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                Room <span className="num text-cyan">{room.id}</span>
              </h1>
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 text-xs"
                onClick={copyRoomCode}
              >
                {copied ? "Copied code" : "Copy code"}
              </button>
            </div>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              {room.scenario.label} · {room.token.symbol} / USD
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-ghost" onClick={onLeaveRoom}>
              Leave room
            </button>
            {isHost ? (
              <button
                type="button"
                className="btn-primary px-5 py-2.5 text-sm"
                disabled={!canStart}
                onClick={onStartGame}
              >
                Start game ({room.players.length}/{room.minPlayers}+)
              </button>
            ) : (
              <span className="rounded-lg border border-line bg-surface px-3 py-2 text-xs text-muted">
                Waiting for host to start…
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-xs leading-relaxed text-warn">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold">Data &amp; scenario disclosure</p>
          <Attribution />
        </div>
        <p className="mt-1">{room.scenario.disclosure}</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
        <section className="card overflow-hidden" aria-label="Seated players">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-5 py-3.5">
            <div>
              <p className="label">Seated players</p>
              <p className="mt-0.5 text-xs font-semibold text-ink">
                {room.players.length} of {room.maxPlayers} joined (minimum {room.minPlayers} to start)
              </p>
            </div>
            <span className="num text-xs font-bold text-cyan">
              {formatUsd(room.startingBankrollUsd, 0)} paper cash
            </span>
          </div>

          <ul className="divide-y divide-line">
            {room.players.map((player) => {
              const isYou = player.id === viewerId;
              return (
                <li key={player.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`size-2 rounded-full ${player.connected ? "bg-accent" : "bg-warn"}`}
                      aria-hidden
                    />
                    <span className="text-sm font-semibold text-ink">{player.displayName}</span>
                    {isYou && (
                      <span className="rounded bg-cyan px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#05080d]">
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
                        className="num rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-muted"
                        title={`Verified devnet wallet: ${player.wallet}`}
                      >
                        {shortAddress(player.wallet, 4)}
                      </span>
                    )}
                  </div>
                  <span className="num text-xs text-subtle">Seat #{player.joinIndex + 1}</span>
                </li>
              );
            })}
          </ul>

          {room.players.length < room.minPlayers && (
            <div className="border-t border-line bg-surface px-5 py-3 text-xs text-muted">
              Need {room.minPlayers - room.players.length} more player(s). To fill seats with bots,
              run{" "}
              <code className="num rounded bg-card px-1.5 py-0.5 text-cyan">
                npm run bots -- --room {room.id} --players {room.minPlayers - room.players.length}
              </code>
              .
            </div>
          )}
        </section>

        <div className="space-y-5">
          <section className="card p-5 space-y-3" aria-label="Display name">
            <p className="label">Your seat name</p>
            <div className="flex gap-2">
              <input
                value={nameInput}
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                onChange={(event) => setNameInput(event.target.value)}
                className="flex-1 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm text-ink outline-none focus:border-cyan"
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
              <p className="label text-cyan">How this room plays</p>
              <Attribution />
            </div>
            <dl className="divide-y divide-line text-xs">
              <div className="flex justify-between py-2">
                <dt className="text-muted">Starting bankroll</dt>
                <dd className="num font-semibold text-ink">
                  {formatUsd(room.startingBankrollUsd, 0)} paper
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Round pace</dt>
                <dd className="num font-semibold text-ink">
                  {room.totalRounds} × {(room.tickMs / 1000).toFixed(1)}s
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Eliminations</dt>
                <dd className="num font-semibold text-ink">
                  {room.cutCount} cut per round · top {room.maxWinners} win
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">
                  {room.mode === "live" ? "Basket baseline depth" : "Pool depth snapshot"}
                </dt>
                <dd className="num font-semibold text-ink">
                  {formatUsdCompact(room.token.liquidityUsd)}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Fee &amp; trade cap</dt>
                <dd className="num font-semibold text-ink">
                  {formatPctUnsigned(room.feeRate * 100, 2)} · 5% of pool
                </dd>
              </div>
            </dl>
            <p className="text-[11px] leading-relaxed text-muted">
              Positions stay hidden until a cut removes you. Ranking uses exit value (what selling
              100% right now nets after slippage and fees).
            </p>
          </section>

          <WalletAuthCard
            welcome={welcome}
            verifiedWallet={verifiedWallet}
            onAuthWallet={onAuthWallet}
            onClearWallet={onClearWallet}
          />
        </div>
      </div>
    </div>
  );
}
