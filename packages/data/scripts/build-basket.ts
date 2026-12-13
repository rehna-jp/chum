/**
 * Builds a room basket from live Coingecko Solana data and prints every
 * candidate, admitted or rejected, with the reason.
 *
 *   npm run basket
 *   npm run basket -- --limit 30 --min-liquidity 25000
 *   npm run basket -- --source trending
 *   npm run basket -- --format json
 */

import { COINGECKO_ATTRIBUTION, COINGECKO_ATTRIBUTION_URL } from "@chum/core";
import {
  CoingeckoClient,
  CoingeckoError,
  buildBasket,
  defaultCacheDir,
  loadEnvFile,
  type BasketConfig,
  type BasketReport,
  type BasketVerdict,
  type CandidateSource,
} from "../src/index.js";

interface Args {
  limit: number | null;
  target: number | null;
  minLiquidityUsd: number | null;
  minPoolAgeHours: number | null;
  maxTop10HolderPct: number | null;
  sources: CandidateSource[];
  rejectUnknownHoneypot: boolean;
  maxSuspiciousReports: number | null;
  noHolderList: boolean;
  fresh: boolean;
  json: boolean;
}

function parseNumber(flag: string, raw: string | undefined): number {
  const value = Number(raw);
  if (raw === undefined || !Number.isFinite(value)) throw new Error(`${flag} expects a number`);
  return value;
}

function parseSources(raw: string | undefined): CandidateSource[] {
  const key = (raw ?? "").toLowerCase();
  if (key === "all") return ["trending_pools", "megafilter", "new_pools"];
  if (key === "new" || key === "new_pools") return ["new_pools"];
  if (key === "trending" || key === "trending_pools") return ["trending_pools"];
  if (key === "megafilter") return ["megafilter"];
  throw new Error(`--source expects all, new, trending or megafilter (got "${raw}")`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    limit: null,
    target: null,
    minLiquidityUsd: null,
    minPoolAgeHours: null,
    maxTop10HolderPct: null,
    sources: [],
    rejectUnknownHoneypot: false,
    maxSuspiciousReports: null,
    noHolderList: false,
    fresh: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case "--limit":
        args.limit = parseNumber(flag, next);
        i += 1;
        break;
      case "--target":
        args.target = parseNumber(flag, next);
        i += 1;
        break;
      case "--min-liquidity":
        args.minLiquidityUsd = parseNumber(flag, next);
        i += 1;
        break;
      case "--min-age-hours":
        args.minPoolAgeHours = parseNumber(flag, next);
        i += 1;
        break;
      case "--max-top10":
        args.maxTop10HolderPct = parseNumber(flag, next);
        i += 1;
        break;
      case "--source":
        args.sources = parseSources(next);
        i += 1;
        break;
      case "--reject-unknown-honeypot":
        args.rejectUnknownHoneypot = true;
        break;
      case "--suspicious-max":
        args.maxSuspiciousReports = parseNumber(flag, next);
        i += 1;
        break;
      case "--no-holder-list":
        args.noHolderList = true;
        break;
      case "--fresh":
        args.fresh = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--format":
        if (next !== "json" && next !== "text") throw new Error("--format expects json or text");
        args.json = next === "json";
        i += 1;
        break;
      default:
        if (flag?.startsWith("--")) throw new Error(`Unknown flag ${flag}`);
    }
  }
  return args;
}

let log: (...args: unknown[]) => void = (...args) => console.log(...args);

const usd = (value: number | null): string => {
  if (value === null) return "unavailable";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  return `$${value.toFixed(2)}`;
};

const pct = (value: number | null): string =>
  value === null ? "unavailable" : `${value.toFixed(2)}%`;

const age = (hours: number | null): string => {
  if (hours === null) return "unavailable";
  if (hours < 1) return `${(hours * 60).toFixed(0)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(0)}d`;
};

const fit = (text: string, width: number): string =>
  text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width);

function printVerdict(verdict: BasketVerdict): void {
  const status = verdict.passed ? "PASS" : "FAIL";
  const label = fit(verdict.symbol ?? verdict.mint.slice(0, 6), 14);
  const sources = verdict.sources.join("+");
  log(
    `${status}  ${label} liq ${usd(verdict.metrics.liquidityUsd).padStart(9)}  ` +
      `age ${age(verdict.metrics.poolAgeHours).padStart(5)}  ` +
      `top10 ${pct(verdict.metrics.top10HolderPct).padStart(11)}` +
      `${verdict.metrics.top10Source ? ` (${verdict.metrics.top10Source})` : ""}  [${sources}]`,
  );
  log(
    `      pool ${verdict.poolAddress} · ${verdict.dexId ?? "unknown dex"} · mint ${verdict.mint}`,
  );
  for (const failure of verdict.failures) {
    log(`      ✗ ${failure.message}`);
  }
  for (const warning of verdict.warnings) {
    log(`      ⚠ ${warning.message}`);
  }
}

function summariseSources(report: BasketReport): void {
  for (const source of report.discovery) {
    if (source.error) {
      log(`  · ${source.source}: unavailable — ${source.error}`);
    } else {
      log(`  · ${source.source}: ${source.pools} pools, ${source.used} usable candidates`);
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.json) log = () => {};

  loadEnvFile();
  const client = new CoingeckoClient({
    onRetry: (event) =>
      console.warn(
        `  ! rate limit / transient error (${event.status ?? "network"}): retrying in ${event.delayMs}ms`,
      ),
  });

  const config: Partial<BasketConfig> = {
    ...(args.limit === null ? {} : { maxCandidates: args.limit }),
    ...(args.target === null ? {} : { targetSize: args.target }),
    ...(args.minLiquidityUsd === null ? {} : { minLiquidityUsd: args.minLiquidityUsd }),
    ...(args.minPoolAgeHours === null ? {} : { minPoolAgeHours: args.minPoolAgeHours }),
    ...(args.maxTop10HolderPct === null ? {} : { maxTop10HolderPct: args.maxTop10HolderPct }),
    ...(args.sources.length === 0 ? {} : { sources: args.sources }),
    ...(args.rejectUnknownHoneypot ? { rejectUnknownHoneypot: true } : {}),
    ...(args.maxSuspiciousReports === null ? {} : { maxSuspiciousReports: args.maxSuspiciousReports }),
    ...(args.noHolderList ? { excludeKnownHolderAddresses: false } : {}),
  };

  const report = await buildBasket({
    client,
    config,
    fresh: args.fresh,
    onProgress: (event) => {
      if (event.stage !== "prepare" || args.json) return;
      if (!process.stdout.isTTY) return;
      process.stdout.write(`\r  preparing ${event.message}…`.padEnd(70));
    },
  });
  if (!args.json && process.stdout.isTTY) process.stdout.write(`\r${" ".repeat(70)}\r`);

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const cfg = report.config;
  log("Chum — basket builder");
  log(`${report.network} · ${COINGECKO_ATTRIBUTION} · ${COINGECKO_ATTRIBUTION_URL}`);
  log(`cache ${defaultCacheDir()}${args.fresh ? " (bypassed)" : ""}`);
  log(
    `rules: liquidity ≥ ${usd(cfg.minLiquidityUsd)}, age ≥ ${cfg.minPoolAgeHours}h, ` +
      `top10 ≤ ${cfg.maxTop10HolderPct}%, mint/freeze revoked, honeypot ${cfg.rejectHoneypot ? "flagged" : "not checked"}` +
      `${cfg.rejectUnknownHoneypot ? " (unknown rejected)" : " (unknown allowed as a warning)"}`,
  );
  log("");
  log("Sources:");
  summariseSources(report);
  log("");

  if (report.candidates.length === 0) {
    log("No candidates to evaluate.");
  } else {
    log(`Candidates (${report.candidates.length}), every one shown:`);
    for (const verdict of report.candidates) {
      printVerdict(verdict);
      log("");
    }
  }

  log("-".repeat(78));
  log(`Basket: ${report.admitted.length} admitted, ${report.rejected.length} rejected`);
  if (report.admitted.length === 0) {
    log("  No token passed every check. Nothing is shown as a basket; relax a threshold or widen the sources.");
  } else {
    for (const verdict of report.admitted) {
      log(
        `  · ${fit(verdict.symbol ?? verdict.mint.slice(0, 8), 12)} ${usd(verdict.metrics.liquidityUsd).padStart(9)} liquidity` +
          `  · top10 ${pct(verdict.metrics.top10HolderPct)}` +
          `  · fetched ${verdict.provenance.tokenInfoFetchedAt ?? "unknown"}`,
      );
    }
  }
  if (!report.targetMet) {
    log(`  Target of ${cfg.targetSize} not met.`);
  }
  for (const note of report.notes) {
    log(`  note: ${note}`);
  }
  log("");
  log(`HTTP calls: ${report.apiCalls} · generated ${report.generatedAt}`);
  log(`${COINGECKO_ATTRIBUTION} — ${COINGECKO_ATTRIBUTION_URL}`);
}

main().catch((error: unknown) => {
  if (error instanceof CoingeckoError) {
    console.error(`\nCoingecko error${error.status === undefined ? "" : ` (HTTP ${error.status})`}: ${error.message}`);
    if (error.code === 10005 || error.status === 403) {
      console.error("The megafilter may not be included in your Coingecko plan; try --source trending.");
    }
  } else {
    console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exitCode = 1;
});
