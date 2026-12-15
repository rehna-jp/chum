/**
 * Runs a complete game with no UI: one host bot creates the room, the others
 * join, the host starts it, everyone trades, and the final standings print.
 *
 *   npm run bots -- --players 8
 *   npm run bots -- --url ws://127.0.0.1:8787 --scenario useless-pump-2026-09-03
 *   npm run bots -- --players 6 --verbose
 *
 * Exit code 0 means the game reached `game_over`; 1 means it timed out or the
 * server rejected something fundamental. Warnings (a rejected order) do not
 * fail the run, because a live player would also have to cope with them.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { COINGECKO_ATTRIBUTION, PROJECT_NAME } from "@chum/core";
import { BOT_STRATEGIES, Bot, type BotStrategy } from "../bot.js";
import { parseArgv, readBoolFlag, readFlag, readNumberFlag } from "../cli.js";

const HELP = `
${PROJECT_NAME} headless bots

Usage: npm run bots -- [options]

  --url <ws url>       Server WebSocket URL (default ws://127.0.0.1:8787)
  --players <n>        Number of bots to seat (default 8)
  --mode <mode>        replay (default) or live
  --scenario <id>      Replay scenario (default: the crash room)
  --mint <mint>        Live token mint (default: first admitted market)
  --timeout-ms <n>     Give up after this long (default 480000)
  --verbose            Log rejected orders and every join
  --help               Show this help
`;

interface RunOptions {
  url: string;
  players: number;
  mode: "replay" | "live";
  scenarioId: string | null;
  mint: string | null;
  timeoutMs: number;
  verbose: boolean;
}

async function main(): Promise<void> {
  const args = parseArgv(process.argv.slice(2));
  if (readBoolFlag(args, "help")) {
    process.stdout.write(HELP);
    return;
  }

  const rawMode = readFlag(args, "mode") ?? "replay";
  if (rawMode !== "replay" && rawMode !== "live") {
    throw new Error(`--mode must be "replay" or "live" (got "${rawMode}")`);
  }

  const options: RunOptions = {
    url: readFlag(args, "url") ?? process.env["CHUM_SERVER_URL"] ?? "ws://127.0.0.1:8787",
    players: Math.max(2, Math.trunc(readNumberFlag(args, "players", 8))),
    mode: rawMode,
    scenarioId: readFlag(args, "scenario") ?? null,
    mint: readFlag(args, "mint") ?? null,
    timeoutMs: readNumberFlag(args, "timeout-ms", 8 * 60_000),
    verbose: readBoolFlag(args, "verbose"),
  };

  const bots: Bot[] = [];
  const shutdown = (): void => {
    for (const bot of bots) void bot.close();
  };
  process.on("SIGINT", () => {
    shutdown();
    process.exit(130);
  });

  try {
    const exitCode = await run(options, bots);
    process.exitCode = exitCode;
  } finally {
    await Promise.allSettled(bots.map((bot) => bot.close()));
  }
}

async function run(options: RunOptions, bots: Bot[]): Promise<number> {
  const host = new Bot({
    url: options.url,
    name: "bot-1",
    strategy: BOT_STRATEGIES[0] ?? "momentum",
    seed: 1,
    observe: true,
    verbose: options.verbose,
  });
  bots.push(host);

  const welcome = await host.connect();
  const players = Math.max(options.players, welcome.limits.minPlayers);
  if (players !== options.players) {
    process.stdout.write(
      `This server needs ${welcome.limits.minPlayers} players to start; running ${players} bots.\n`,
    );
  }

  if (options.mode === "live") {
    const live = welcome.live;
    if (!live || !live.enabled) {
      process.stderr.write(
        `Live mode unavailable: ${live?.reason ?? "not enabled on server"}. Use Replay mode (default).\n`,
      );
      return 1;
    }
    const mint = options.mint ?? live.markets[0]?.mint;
    if (mint === undefined) {
      process.stderr.write("The server offers no admitted Live markets.\n");
      return 1;
    }
    if (!live.markets.some((market) => market.mint === mint)) {
      process.stderr.write(
        `Unknown live mint "${mint}". Server has: ${live.markets.map((market) => market.mint).join(", ")}\n`,
      );
      return 1;
    }
    host.createLiveRoom(mint, players);
  } else {
    const scenarioId =
      options.scenarioId ??
      welcome.scenarios.find((scenario) => scenario.kind === "crash")?.id ??
      welcome.scenarios[0]?.id;

    if (scenarioId === undefined) {
      process.stderr.write("The server offers no replay scenarios.\n");
      return 1;
    }
    if (!welcome.scenarios.some((scenario) => scenario.id === scenarioId)) {
      process.stderr.write(
        `Unknown scenario "${scenarioId}". Server has: ${welcome.scenarios.map((scenario) => scenario.id).join(", ")}\n`,
      );
      return 1;
    }
    host.createRoom(scenarioId, players);
  }

  await waitUntil(() => host.room !== null, 10_000, "the room to be created");
  const room = host.room;
  if (room === null) return 1;
  const roomId = room.id;

  const scenario = room.scenario;
  process.stdout.write(
    `\n${PROJECT_NAME} · room ${roomId} · ${scenario.label} · ${scenario.symbol} ` +
      `${scenario.changePct >= 0 ? "+" : ""}${scenario.changePct.toFixed(1)}% over 24h\n` +
      `${players} bots, ${room.startingBankrollUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })} paper bankroll, ` +
      `${room.totalRounds} rounds, last ${room.maxWinners} win\n\n`,
  );

  for (let index = 2; index <= players; index += 1) {
    const strategy = BOT_STRATEGIES[(index - 1) % BOT_STRATEGIES.length] ?? "momentum";
    const bot = new Bot({
      url: options.url,
      name: `bot-${index}`,
      strategy: strategy satisfies BotStrategy,
      seed: index,
      verbose: options.verbose,
    });
    bots.push(bot);
    await bot.connect();
    bot.joinRoom(roomId);
    await waitUntil(() => bot.room !== null, 10_000, `${bot.name} to join`);
  }

  await waitUntil(
    () => (host.room?.players.length ?? 0) >= players,
    15_000,
    `all ${players} bots to be seated`,
  );

  process.stdout.write(`Starting in the lobby as host…\n\n`);
  host.startGame();

  await waitUntil(
    () => bots.some((bot) => bot.gameOver !== null),
    options.timeoutMs,
    "the game to finish",
  );

  const finished = bots.find((bot) => bot.gameOver !== null);
  if (finished?.gameOver === null || finished?.gameOver === undefined) return 1;

  // Let the trailing room_state frames land before comparing final numbers.
  await sleep(200);
  printResults(finished.gameOver, bots);

  const drifted = bots.filter(
    (bot) =>
      bot.eliminatedRound !== null &&
      bot.eliminatedEquityUsd !== null &&
      Math.abs(bot.equityUsd - bot.eliminatedEquityUsd) > 0.01,
  );
  if (drifted.length > 0) {
    process.stderr.write(
      `\nEliminated books drifted after their cut: ` +
        drifted
          .map(
            (bot) =>
              `${bot.name} cut at ${bot.eliminatedEquityUsd?.toFixed(2)} now ${bot.equityUsd.toFixed(2)}`,
          )
          .join(", ") +
        "\n",
    );
    return 1;
  }
  return 0;
}

function printResults(over: NonNullable<Bot["gameOver"]>, bots: Bot[]): void {
  const rows = [...bots]
    .map((bot) => ({
      name: bot.name,
      strategy: bot.strategy,
      equityUsd: bot.equityUsd,
      pnlPct: bot.pnlPct,
      trades: bot.trades.length,
      slippageUsd: bot.trades.reduce((total, trade) => total + trade.slippageUsd + trade.feeUsd, 0),
      eliminatedRound: bot.eliminatedRound,
    }))
    .sort((a, b) => b.equityUsd - a.equityUsd);

  const lines: string[] = [];
  lines.push("");
  lines.push("=".repeat(78));
  lines.push(`Game over after ${over.roundsPlayed}/${over.totalRounds} rounds · ${over.scenario.label}`);
  lines.push("=".repeat(78));
  lines.push(
    `${"bot".padEnd(10)} ${"strategy".padEnd(9)} ${"equity".padStart(12)} ${"pnl".padStart(8)} ` +
      `${"trades".padStart(6)} ${"cost".padStart(10)}  status`,
  );
  for (const row of rows) {
    const status =
      row.eliminatedRound === null ? "winner" : `cut in round ${row.eliminatedRound}`;
    lines.push(
      `${row.name.padEnd(10)} ${row.strategy.padEnd(9)} ${row.equityUsd.toFixed(2).padStart(12)} ` +
        `${`${row.pnlPct >= 0 ? "+" : ""}${row.pnlPct.toFixed(2)}%`.padStart(8)} ` +
        `${String(row.trades).padStart(6)} ${row.slippageUsd.toFixed(2).padStart(10)}  ${status}`,
    );
  }
  lines.push("");
  lines.push(`Winners: ${over.winners.map((winner) => `${winner.displayName} ${winner.pnlPct.toFixed(2)}%`).join(", ") || "none"}`);
  lines.push(`"cost" is slippage plus fees paid on this bot's fills, in paper USD.`);
  lines.push(`${COINGECKO_ATTRIBUTION}`);
  lines.push("");
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function waitUntil(check: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}`);
    }
    await sleep(20);
  }
}

main().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[${PROJECT_NAME}] bots failed: ${detail}\n`);
  process.exitCode = 1;
});
