/**
 * Prints a cached Replay scenario tick by tick.
 *
 *   npm run replay:play -- --id ponke-crash-2026-12-11
 *   npm run replay:play -- --id useless-pump-2026-09-03 --speed 960
 *
 * The output is a pure function of (file, tickMs, speed): no clock and no
 * randomness. `--json` emits the same marks for tests or UI fixtures.
 */

import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
  ReplayPlayback,
} from "@chum/core";
import {
  REPLAY_DIR,
  REPLAY_SCENARIOS,
  loadReplayIndex,
  loadReplayScenarioById,
} from "../src/index.js";

interface Args {
  id: string;
  tickMs: number | undefined;
  speed: number | undefined;
  json: boolean;
}

const usd = (value: number): string =>
  `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 8 : 4 })}`;

function parseArgs(argv: string[]): Args {
  const args: Args = { id: REPLAY_SCENARIOS[0]?.id ?? "", tickMs: undefined, speed: undefined, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case "--id":
        if (!next) throw new Error("--id needs a scenario id");
        args.id = next;
        i += 1;
        break;
      case "--tick-ms":
        args.tickMs = Number(next);
        i += 1;
        break;
      case "--speed":
        args.speed = Number(next);
        i += 1;
        break;
      case "--json":
        args.json = true;
        break;
      default:
        if (flag?.startsWith("--")) throw new Error(`Unknown flag ${flag}`);
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const scenario = loadReplayScenarioById(args.id, REPLAY_DIR);
  const { file, series } = scenario;
  const playback = new ReplayPlayback(series, {
    ...(args.tickMs === undefined ? {} : { tickMs: args.tickMs }),
    ...(args.speed === undefined ? {} : { speed: args.speed }),
  });

  const ticks: unknown[] = [];
  ticks.push(playback.current());
  while (!playback.complete) ticks.push(playback.advance());

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          id: file.id,
          label: file.label,
          kind: file.kind,
          source: file.source,
          fetchedAt: file.fetchedAt,
          liquidity: file.liquidity,
          stats: file.stats,
          tickMs: playback.tickMs,
          speed: playback.speed,
          totalTicks: playback.totalTicks,
          ticks,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`Chum — Replay preview · ${file.label}`);
  console.log(`${file.window.start} → ${file.window.end} · ${file.stats.candleCount} real minute candles`);
  console.log(
    `close ${usd(file.stats.firstClose)} → ${usd(file.stats.lastClose)} (${file.stats.changePct >= 0 ? "+" : ""}${file.stats.changePct.toFixed(1)}%) · max drawdown ${file.stats.maxDrawdownPct.toFixed(1)}% · max runup +${file.stats.maxRunupPct.toFixed(1)}%`,
  );
  console.log(
    `liquidity snapshot ${file.liquidity.usd === null ? "unavailable" : usd(file.liquidity.usd)} (${file.liquidity.fetchedAt}) — not historical`,
  );
  console.log(
    `${playback.totalTicks} rounds (${playback.totalTicks + 1} price marks) · ${playback.tickMs / 1000}s per tick · ${playback.marketTimePerTickMs / 60_000} min of market time per tick\n`,
  );
  console.log("mark  scenario time          price          age      held  progress");
  for (const tick of ticks as Array<ReturnType<ReplayPlayback["current"]>>) {
    const age = tick.markAgeMs === 0 ? "now" : `${Math.round(tick.markAgeMs / 1000)}s`;
    console.log(
      `${String(tick.tick).padStart(4)}  ${tick.scenarioTime}  ${usd(tick.priceUsd).padStart(13)}  ${age.padStart(7)}  ${tick.holding ? "yes " : "no  "}  ${(tick.progress * 100).toFixed(0).padStart(3)}%${tick.complete ? "  (end)" : ""}`,
    );
  }
  console.log(`\n${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`);
  console.log("Every price above is a real candle close from the cached file; gaps hold the last close.");
}

try {
  const index = loadReplayIndex(REPLAY_DIR);
  if (index.scenarios.length > 1) {
    // Keep the list handy without making it the main output.
    console.error(`Scenarios: ${index.scenarios.map((entry) => entry.id).join(", ")}`);
  }
  main();
} catch (error) {
  console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
