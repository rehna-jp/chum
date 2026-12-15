/**
 * Reads mint and freeze authority straight from each basket candidate's mint
 * account over Solana RPC and compares them with the Coingecko Token Info values
 * already in the committed market snapshot.
 *
 *   npm run authorities:check
 *   npm run authorities:check -- --rpc https://api.mainnet-beta.solana.com
 *
 * Writes `data/market/authorities.json`. Every result keeps the Coingecko value,
 * the on-chain value and an explicit match / mismatch / unknown status; a
 * failed RPC call is recorded as an error, never as a match.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AUTHORITY_REPORT_PATH,
  AUTHORITY_REPORT_SCHEMA_VERSION,
  DEFAULT_MAINNET_RPC_URL,
  compareAuthority,
  fetchMintAuthority,
  loadEnvFile,
  loadMarketSnapshot,
  overallAuthorityStatus,
  type AuthorityReport,
  type TokenAuthorityCheck,
} from "../src/index.js";

interface Args {
  rpcUrl: string;
  out: string;
  limit: number;
  only: string | null;
}

function parseArgs(argv: string[]): Args {
  const envRpc = process.env["CHUM_AUTHORITY_RPC_URL"];
  const args: Args = {
    rpcUrl: envRpc !== undefined && envRpc.trim().length > 0 ? envRpc.trim() : DEFAULT_MAINNET_RPC_URL,
    out: AUTHORITY_REPORT_PATH,
    limit: 4,
    only: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--rpc") args.rpcUrl = argv[++index] ?? args.rpcUrl;
    else if (flag === "--out") args.out = argv[++index] ?? args.out;
    else if (flag === "--limit") {
      const value = Number(argv[++index]);
      if (!Number.isInteger(value) || value < 1 || value > 16) {
        throw new Error("--limit expects an integer between 1 and 16");
      }
      args.limit = value;
    } else if (flag === "--only") {
      args.only = (argv[++index] ?? "").toLowerCase();
      if (args.only.length === 0) throw new Error("--only expects a mint or symbol");
    } else if (flag === "--help" || flag === "-h") {
      console.log(
        "usage: npm run authorities:check -- [--rpc <mainnet rpc>] [--out <file>] [--limit 4] [--only <mint|symbol>]",
      );
      process.exit(0);
    } else {
      throw new Error(`unknown flag "${flag}"`);
    }
  }
  return args;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs at most `limit` RPC calls at once. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const index = next;
      next += 1;
      const item = items[index];
      if (index >= items.length || item === undefined) return;
      results[index] = await task(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function label(status: string): string {
  if (status === "match") return "MATCH";
  if (status === "mismatch") return "MISMATCH";
  if (status === "coingecko_unknown") return "CG UNKNOWN";
  return "ERROR";
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  loadEnvFile();

  const snapshot = loadMarketSnapshot();
  const candidates = snapshot.basket.candidates.filter((candidate) => {
    if (args.only === null) return true;
    return (
      candidate.mint.toLowerCase() === args.only ||
      (candidate.symbol ?? "").toLowerCase() === args.only
    );
  });
  if (candidates.length === 0) {
    throw new Error(`No snapshot candidate matches "${args.only ?? "?"}".`);
  }

  console.log("Chum — on-chain mint authority check");
  console.log(`rpc      ${args.rpcUrl}`);
  console.log(`snapshot ${snapshot.generatedAt} · ${candidates.length} candidate(s)`);
  console.log("coingecko = Token Info value from the committed snapshot; on-chain = getAccountInfo jsonParsed");
  console.log("");

  const results = await mapLimit(candidates, args.limit, async (candidate): Promise<TokenAuthorityCheck> => {
    try {
      const account = await fetchMintAuthority(candidate.mint, { rpcUrl: args.rpcUrl });
      if (!account.exists) {
        return {
          mint: candidate.mint,
          status: "error",
          overall: "error",
          mintAuthority: null,
          freezeAuthority: null,
          tokenProgram: null,
          decimals: null,
          error: "Mint account not found on this RPC.",
        };
      }
      const mintCheck = compareAuthority(
        candidate.metrics.mintAuthorityActive,
        account.mintAuthority,
      );
      const freezeCheck = compareAuthority(
        candidate.metrics.freezeAuthorityActive,
        account.freezeAuthority,
      );
      return {
        mint: candidate.mint,
        status: "checked",
        overall: overallAuthorityStatus(mintCheck, freezeCheck),
        mintAuthority: mintCheck,
        freezeAuthority: freezeCheck,
        tokenProgram: account.tokenProgram,
        decimals: account.decimals,
        error: null,
      };
    } catch (error) {
      return {
        mint: candidate.mint,
        status: "error",
        overall: "error",
        mintAuthority: null,
        freezeAuthority: null,
        tokenProgram: null,
        decimals: null,
        error: errorMessage(error).slice(0, 300),
      };
    }
  });

  for (const [index, result] of results.entries()) {
    const candidate = candidates[index];
    const symbol = (candidate?.symbol ?? candidate?.mint.slice(0, 8) ?? "?").padEnd(10);
    if (result.status === "error") {
      console.log(`  ${symbol} ${label(result.overall).padEnd(13)} ${result.error ?? ""}`);
      continue;
    }
    const mint = result.mintAuthority;
    const freeze = result.freezeAuthority;
    console.log(
      `  ${symbol} ${label(result.overall).padEnd(13)} ` +
        `mint cg=${mint?.coingeckoActive ?? "?"} chain=${mint?.onchainActive ? "active" : "revoked"} ${label(mint?.status ?? "error")}, ` +
        `freeze cg=${freeze?.coingeckoActive ?? "?"} chain=${freeze?.onchainActive ? "active" : "revoked"} ${label(freeze?.status ?? "error")}`,
    );
  }

  const report: AuthorityReport = {
    schemaVersion: AUTHORITY_REPORT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    network: "mainnet-beta",
    rpcEndpoint: args.rpcUrl,
    coingeckoSnapshotGeneratedAt: snapshot.generatedAt,
    source: "solana-rpc",
    note:
      "Mint and freeze authority read from each token mint account with getAccountInfo (jsonParsed) on Solana mainnet-beta, " +
      "then compared with the Coingecko Token Info value in data/market/latest.json. No signature was used; this is a read-only check.",
    results,
  };

  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const checked = results.filter((result) => result.status === "checked").length;
  const matching = results.filter((result) => result.overall === "match").length;
  const mismatched = results.filter((result) => result.overall === "mismatch").length;
  console.log("");
  console.log(
    `wrote ${args.out}: ${checked}/${results.length} checked, ${matching} match, ` +
      `${mismatched} mismatch, ${results.length - checked} rpc error`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
