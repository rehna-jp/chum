/**
 * On-chain mint / freeze authority check (spec 6.7).
 *
 * Coingecko Token Info reports each authority as active (`"yes"`), revoked
 * (`"no"`) or unknown (`null`). This module reads the same two authorities
 * straight from the token mint account over Solana RPC (`getAccountInfo` with
 * `jsonParsed`), then compares the two answers.
 *
 * The comparison is pure and fails closed: a missing Coingecko value is
 * `coingecko_unknown`, never a match. `scripts/check-authorities.ts` writes the
 * result to `data/market/authorities.json` so the web app can render it without
 * an RPC call on page load.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./env.js";

export const AUTHORITY_REPORT_SCHEMA_VERSION = 1;
export const AUTHORITY_REPORT_FILE = "authorities.json";
export const DEFAULT_MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";
export const DEFAULT_AUTHORITY_RPC_TIMEOUT_MS = 15_000;

/** The tokens are mainnet mints, so the check runs against mainnet-beta. */
export type AuthorityNetwork = "mainnet-beta";

/** Per-authority comparison result. */
export type AuthorityComparison = "match" | "mismatch" | "coingecko_unknown";
export type AuthorityOverall = AuthorityComparison | "error";

export interface AuthoritySideCheck {
  /** Coingecko Token Info: true = authority active, false = revoked, null = unknown. */
  coingeckoActive: boolean | null;
  /** Base58 authority published by the mint account, or null when revoked. */
  onchainAuthority: string | null;
  /** Convenience mirror of `onchainAuthority !== null`. */
  onchainActive: boolean | null;
  status: AuthorityComparison;
}

export interface TokenAuthorityCheck {
  mint: string;
  /** `checked` means the mint account was read; `error` means it was not. */
  status: "checked" | "error";
  overall: AuthorityOverall;
  mintAuthority: AuthoritySideCheck | null;
  freezeAuthority: AuthoritySideCheck | null;
  /** SPL Token or Token-2022 program that owns the mint. */
  tokenProgram: string | null;
  decimals: number | null;
  error: string | null;
}

export interface AuthorityReport {
  schemaVersion: typeof AUTHORITY_REPORT_SCHEMA_VERSION;
  generatedAt: string;
  network: AuthorityNetwork;
  /** Public RPC endpoint used. No API key is stored or shown. */
  rpcEndpoint: string;
  /** Generation time of the Coingecko snapshot the comparison used. */
  coingeckoSnapshotGeneratedAt: string;
  source: "solana-rpc";
  note: string;
  results: TokenAuthorityCheck[];
}

/** A parsed mint account from `getAccountInfo` (`encoding: "jsonParsed"`). */
export interface ParsedMintAccount {
  exists: boolean;
  tokenProgram: string | null;
  decimals: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${field} must be a non-empty string or null`);
  }
  return value;
}

/**
 * Compares one authority. Coingecko's curated flag is the baseline; the RPC is
 * the independent second opinion the badge reports on.
 */
export function compareAuthority(
  coingeckoActive: boolean | null,
  onchainAuthority: string | null,
): AuthoritySideCheck {
  const onchainActive = onchainAuthority !== null;
  let status: AuthorityComparison;
  if (coingeckoActive === null) status = "coingecko_unknown";
  else status = coingeckoActive === onchainActive ? "match" : "mismatch";
  return { coingeckoActive, onchainAuthority, onchainActive, status };
}

/** Folds the two per-authority results into the badge state. */
export function overallAuthorityStatus(
  mint: AuthoritySideCheck | null,
  freeze: AuthoritySideCheck | null,
): AuthorityComparison {
  const checks = [mint, freeze].filter((check): check is AuthoritySideCheck => check !== null);
  if (checks.some((check) => check.status === "mismatch")) return "mismatch";
  if (checks.length === 0 || checks.some((check) => check.status === "coingecko_unknown")) {
    return "coingecko_unknown";
  }
  return "match";
}

/**
 * Parses the `result.value` of a `getAccountInfo` jsonParsed response. Returns
 * `exists: false` for a null account, and throws when the account is not a
 * parsed mint rather than guessing.
 */
export function parseMintAccount(value: unknown): ParsedMintAccount {
  if (value === null) {
    return {
      exists: false,
      tokenProgram: null,
      decimals: null,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }
  if (!isRecord(value)) throw new Error("getAccountInfo result.value must be an object or null");
  if (typeof value["owner"] !== "string" || value["owner"].length === 0) {
    throw new Error("getAccountInfo result.value.owner must be a program id");
  }
  const data = value["data"];
  if (!isRecord(data)) throw new Error("getAccountInfo result.value.data must be an object");
  const parsed = data["parsed"];
  if (!isRecord(parsed) || parsed["type"] !== "mint") {
    throw new Error("the account is not a parsed SPL mint");
  }
  const info = parsed["info"];
  if (!isRecord(info)) throw new Error("parsed mint info is missing");

  const decimals = info["decimals"];
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0) {
    throw new Error("parsed mint decimals must be a non-negative integer");
  }

  return {
    exists: true,
    tokenProgram: value["owner"],
    decimals,
    mintAuthority: optionalString(info["mintAuthority"], "mintAuthority"),
    freezeAuthority: optionalString(info["freezeAuthority"], "freezeAuthority"),
  };
}

export interface FetchMintAuthorityOptions {
  rpcUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Reads one mint over JSON-RPC. Network failures throw; callers record them. */
export async function fetchMintAuthority(
  mint: string,
  options: FetchMintAuthorityOptions = {},
): Promise<ParsedMintAccount> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    throw new Error(`"${mint}" is not a base58 Solana address`);
  }
  const rpcUrl = options.rpcUrl ?? DEFAULT_MAINNET_RPC_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [mint, { encoding: "jsonParsed", commitment: "confirmed" }],
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_AUTHORITY_RPC_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Solana RPC returned HTTP ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error("Solana RPC returned a non-object response");
  if (isRecord(body["error"])) {
    const message = body["error"]["message"];
    throw new Error(`Solana RPC error: ${typeof message === "string" ? message : "unknown error"}`);
  }
  const result = body["result"];
  if (!isRecord(result)) throw new Error("Solana RPC response is missing result");
  return parseMintAccount(result["value"] ?? null);
}

/* ------------------------------------------------------------------ */
/* Committed report                                                    */
/* ------------------------------------------------------------------ */

export const AUTHORITY_REPORT_PATH = join(REPO_ROOT, "data", "market", AUTHORITY_REPORT_FILE);

function fail(message: string): never {
  throw new Error(`Invalid authority report: ${message}`);
}

function requireIso(value: unknown, field: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    fail(`${field} must be an ISO timestamp`);
  }
  return value;
}

function parseSide(value: unknown, field: string): AuthoritySideCheck | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) fail(`${field} must be an object or null`);
  const coingeckoActive = value["coingeckoActive"];
  if (coingeckoActive !== null && typeof coingeckoActive !== "boolean") {
    fail(`${field}.coingeckoActive must be a boolean or null`);
  }
  const onchainAuthority = value["onchainAuthority"];
  if (onchainAuthority !== null && typeof onchainAuthority !== "string") {
    fail(`${field}.onchainAuthority must be a string or null`);
  }
  const status = value["status"];
  if (status !== "match" && status !== "mismatch" && status !== "coingecko_unknown") {
    fail(`${field}.status must be match, mismatch or coingecko_unknown`);
  }
  return {
    coingeckoActive: coingeckoActive as boolean | null,
    onchainAuthority: onchainAuthority as string | null,
    onchainActive: typeof onchainAuthority === "string",
    status,
  };
}

/** Validates the committed JSON. Unknown extra fields are ignored. */
export function parseAuthorityReport(input: unknown): AuthorityReport {
  if (!isRecord(input)) fail("root must be an object");
  if (input["schemaVersion"] !== AUTHORITY_REPORT_SCHEMA_VERSION) {
    fail(`schemaVersion must be ${AUTHORITY_REPORT_SCHEMA_VERSION}`);
  }
  if (input["network"] !== "mainnet-beta") fail('network must be "mainnet-beta"');
  if (input["source"] !== "solana-rpc") fail('source must be "solana-rpc"');

  const results = input["results"];
  if (!Array.isArray(results)) fail("results must be an array");

  return {
    schemaVersion: AUTHORITY_REPORT_SCHEMA_VERSION,
    generatedAt: requireIso(input["generatedAt"], "generatedAt"),
    network: "mainnet-beta",
    rpcEndpoint: typeof input["rpcEndpoint"] === "string" ? input["rpcEndpoint"] : "",
    coingeckoSnapshotGeneratedAt: requireIso(
      input["coingeckoSnapshotGeneratedAt"],
      "coingeckoSnapshotGeneratedAt",
    ),
    source: "solana-rpc",
    note: typeof input["note"] === "string" ? input["note"] : "",
    results: results.map((entry, index): TokenAuthorityCheck => {
      if (!isRecord(entry)) fail(`results[${index}] must be an object`);
      const mint = entry["mint"];
      if (typeof mint !== "string" || mint.length === 0) fail(`results[${index}].mint is required`);
      const status = entry["status"];
      if (status !== "checked" && status !== "error") {
        fail(`results[${index}].status must be checked or error`);
      }
      const overall = entry["overall"];
      if (
        overall !== "match" &&
        overall !== "mismatch" &&
        overall !== "coingecko_unknown" &&
        overall !== "error"
      ) {
        fail(`results[${index}].overall is invalid`);
      }
      return {
        mint,
        status,
        overall,
        mintAuthority: parseSide(entry["mintAuthority"], `results[${index}].mintAuthority`),
        freezeAuthority: parseSide(entry["freezeAuthority"], `results[${index}].freezeAuthority`),
        tokenProgram:
          typeof entry["tokenProgram"] === "string" ? entry["tokenProgram"] : null,
        decimals: typeof entry["decimals"] === "number" ? entry["decimals"] : null,
        error: typeof entry["error"] === "string" ? entry["error"] : null,
      };
    }),
  };
}

/**
 * Loads the committed check. A missing file means "never checked" (null), not
 * an error: the basket still renders, just without the badge.
 */
export function loadAuthorityReport(path = AUTHORITY_REPORT_PATH): AuthorityReport | null {
  if (!existsSync(path)) return null;
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`Could not read authority report at ${path}.`, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Authority report at ${path} is not valid JSON.`, { cause: error });
  }
  return parseAuthorityReport(parsed);
}
