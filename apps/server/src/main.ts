/**
 * Server entrypoint.
 *
 * `npm run dev:server` at the repo root builds the packages and runs this file
 * through tsx. `node apps/server/dist/main.js` runs the compiled build.
 */

import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
  DEFAULT_TWAP_MIN_SAMPLES,
  DEFAULT_TWAP_WINDOW_MS,
  PROJECT_NAME,
  PROJECT_TAGLINE,
} from "@chum/core";
import { PROTOCOL_VERSION } from "@chum/protocol";
import { DEFAULT_LIVE_POLL_MS, loadEnvFile } from "@chum/data";
import { parseArgv, readBoolFlag, readFlag, readNumberFlag } from "./cli.js";
import { LiveMarketCatalog, createLiveFeedFromEnv } from "./live.js";
import { createMemoReceiptWriter } from "./receipt.js";
import { GameServer } from "./server.js";

const HELP = `
${PROJECT_NAME} — Replay & Live game server

Usage: node dist/main.js [options]

  --port <n>            WebSocket/HTTP port (default 8787, env PORT)
  --host <addr>         Bind address (default 127.0.0.1, env HOST)
  --tick-ms <n>         Wall-clock milliseconds per Replay round (default 5000)
  --speed <n>           Replay market ms per real ms (default 480 = 40 market minutes per round)
  --live-tick-ms <n>    Wall-clock milliseconds per Live round (default 90000)
  --live-rounds <n>     Rounds in a Live room (default 12)
  --live-poll-ms <n>    Coingecko Live poll interval in ms (default ${DEFAULT_LIVE_POLL_MS}, min 1000)
  --twap-window-ms <n>  Live TWAP window length in ms (default ${DEFAULT_TWAP_WINDOW_MS})
  --twap-min-samples <n> Minimum Live observations before a TWAP mark exists (default ${DEFAULT_TWAP_MIN_SAMPLES})
  --min-players <n>     Players needed to start (default 4)
  --max-players <n>     Room capacity (default 16, max 16)
  --bankroll <usd>      Starting paper balance (default 10000)
  --cut-count <n>       Players removed per cut (default 1)
  --max-winners <n>     Last players standing who win (default 3)
  --fee <fraction>      Swap fee per fill (default 0.003)
  --max-rooms <n>       Concurrent rooms (default 32)
  --quiet               Only log room lifecycle events
  --help                Show this help

Endpoints: ws://host:port (game), GET /health (JSON status).
Replay (default): prices come from cached Coingecko candles, offline and deterministic.
Live (optional): polls Coingecko onchain token_price when COINGECKO_API_KEY is set.
Devnet memo receipt: set CHUM_MEMO_KEYPAIR (or ~/.config/solana/id.json) to a
funded devnet keypair; CHUM_MEMO_RECEIPTS=off disables it.
`;

async function main(): Promise<void> {
  const args = parseArgv(process.argv.slice(2));
  if (readBoolFlag(args, "help")) {
    process.stdout.write(HELP);
    return;
  }

  const port = Number(readFlag(args, "port") ?? process.env["PORT"] ?? 8787);
  const host = readFlag(args, "host") ?? process.env["HOST"] ?? "127.0.0.1";
  const quiet = readBoolFlag(args, "quiet");

  // Optional devnet memo receipt (spec 6.7). The key is read from the
  // environment, never printed, and only ever used on devnet.
  loadEnvFile();
  const log = quiet ? () => {} : (line: string) => console.log(line);
  const receiptWriter = createMemoReceiptWriter({ log });
  const liveCatalog = LiveMarketCatalog.load();
  const liveSetup = createLiveFeedFromEnv({
    catalog: liveCatalog,
    pollMs: readNumberFlag(args, "live-poll-ms", DEFAULT_LIVE_POLL_MS),
    windowMs: readNumberFlag(args, "twap-window-ms", DEFAULT_TWAP_WINDOW_MS),
    minSamples: readNumberFlag(args, "twap-min-samples", DEFAULT_TWAP_MIN_SAMPLES),
    log,
  });

  const server = new GameServer({
    port,
    host,
    tickMs: readNumberFlag(args, "tick-ms", 5_000),
    liveTickMs: readNumberFlag(args, "live-tick-ms", 90_000),
    liveRounds: readNumberFlag(args, "live-rounds", 12),
    speed: readNumberFlag(args, "speed", 480),
    minPlayers: readNumberFlag(args, "min-players", 4),
    maxPlayers: readNumberFlag(args, "max-players", 16),
    startingBankrollUsd: readNumberFlag(args, "bankroll", 10_000),
    cutCount: readNumberFlag(args, "cut-count", 1),
    maxWinners: readNumberFlag(args, "max-winners", 3),
    feeRate: readNumberFlag(args, "fee", 0.003),
    maxRooms: readNumberFlag(args, "max-rooms", 32),
    liveCatalog,
    liveFeed: liveSetup.feed,
    liveUnavailableReason: liveSetup.reason,
    receiptWriter,
    ...(quiet ? { log: () => {} } : {}),
  });

  const { url, port: boundPort } = await server.listen();
  printBanner(server, url, boundPort);

  const shutdown = async (signal: string): Promise<void> => {
    process.stdout.write(`\n[${PROJECT_NAME}] ${signal}; closing ${server.roomCount} room(s)\n`);
    await server.close();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

function printBanner(server: GameServer, url: string, port: number): void {
  const options = server.options;
  const marketMinutesPerRound = Math.round((options.tickMs * options.speed) / 60_000);
  const lines: string[] = [];

  lines.push("");
  lines.push(`${PROJECT_NAME} — ${PROJECT_TAGLINE}`);
  lines.push(`${"=".repeat(64)}`);
  lines.push(`Game     ${url}   (protocol v${PROTOCOL_VERSION})`);
  lines.push(`Health   http://${options.host === "0.0.0.0" ? "127.0.0.1" : options.host}:${port}/health`);
  lines.push(
    `Rooms    ${options.minPlayers}-${options.maxPlayers} players, $${options.startingBankrollUsd.toLocaleString("en-US")} paper bankroll, ` +
      `${options.cutCount} cut per cut round, last ${options.maxWinners} win`,
  );
  lines.push(
    `Timing   ${options.tickMs}ms per round at ${options.speed}x ` +
      `(${marketMinutesPerRound} market minutes per round)`,
  );
  lines.push(`Fee      ${(options.feeRate * 100).toFixed(2)}% per fill, 5% of pool liquidity per trade`);
  lines.push(
    `Receipt  ${
      options.receiptWriter !== null && options.receiptWriter.enabled
        ? `devnet Memo as ${options.receiptWriter.feePayer ?? "unknown signer"}`
        : "off — game ends without an on-chain memo"
    }`,
  );
  const live = server.liveInfo();
  lines.push(
    `Live     ${
      live.enabled
        ? `${live.markets.length} admitted tokens, poll ${(live.pollMs / 1000).toFixed(1)}s, ` +
          `${(live.twapWindowMs / 1000).toFixed(0)}s TWAP (min ${live.twapMinSamples}), ` +
          `${options.liveRounds} × ${(options.liveTickMs / 1000).toFixed(0)}s rounds`
        : `unavailable (${live.reason ?? "disabled"})`
    }`,
  );
  lines.push("");
  lines.push("Scenarios (cached Coingecko minute candles, nothing generated):");
  for (const scenario of server.catalog.list()) {
    const change = `${scenario.changePct >= 0 ? "+" : ""}${scenario.changePct.toFixed(1)}%`;
    lines.push(
      `  ${scenario.id.padEnd(26)} ${scenario.symbol.padEnd(8)} ${change.padStart(7)}  ` +
        `${String(scenario.candleCount).padStart(4)} candles  ${scenario.label}`,
    );
  }
  lines.push("");
  lines.push(`Paper money only. ${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`);
  lines.push(`Start a headless game:  npm run bots -- --players 8`);
  lines.push("");

  process.stdout.write(`${lines.join("\n")}\n`);
}

main().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[${PROJECT_NAME}] failed to start: ${detail}\n`);
  process.exitCode = 1;
});
