import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AUTHORITY_REPORT_SCHEMA_VERSION,
  compareAuthority,
  fetchMintAuthority,
  loadAuthorityReport,
  overallAuthorityStatus,
  parseAuthorityReport,
  parseMintAccount,
  type AuthorityReport,
} from "../src/authority.js";

test("compareAuthority matches only when Coingecko and the chain agree", () => {
  assert.deepEqual(compareAuthority(false, null), {
    coingeckoActive: false,
    onchainAuthority: null,
    onchainActive: false,
    status: "match",
  });

  const active = compareAuthority(true, "SomeAuthority111111111111111111111111111111");
  assert.equal(active.status, "match");
  assert.equal(active.onchainActive, true);

  const mismatch = compareAuthority(false, "SomeAuthority111111111111111111111111111111");
  assert.equal(mismatch.status, "mismatch");
  assert.equal(mismatch.coingeckoActive, false);
  assert.equal(mismatch.onchainActive, true);

  const unknown = compareAuthority(null, null);
  assert.equal(unknown.status, "coingecko_unknown");
  assert.equal(unknown.onchainActive, false, "a null authority is still a known on-chain fact");
});

test("overallAuthorityStatus fails closed on unknown and reports mismatch first", () => {
  const match = compareAuthority(false, null);
  const mismatch = compareAuthority(true, null);
  const unknown = compareAuthority(null, null);

  assert.equal(overallAuthorityStatus(match, match), "match");
  assert.equal(overallAuthorityStatus(match, unknown), "coingecko_unknown");
  assert.equal(overallAuthorityStatus(match, mismatch), "mismatch");
  assert.equal(overallAuthorityStatus(null, null), "coingecko_unknown");
});

test("parseMintAccount reads revoked and active authorities from jsonParsed", () => {
  const revoked = parseMintAccount({
    owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    data: {
      program: "spl-token-2022",
      parsed: {
        type: "mint",
        info: {
          decimals: 6,
          mintAuthority: null,
          freezeAuthority: null,
          supply: "999663576587640",
        },
      },
    },
  });
  assert.deepEqual(revoked, {
    exists: true,
    tokenProgram: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    decimals: 6,
    mintAuthority: null,
    freezeAuthority: null,
  });

  const active = parseMintAccount({
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    data: {
      parsed: {
        type: "mint",
        info: { decimals: 9, mintAuthority: "MintAuthority111", freezeAuthority: null },
      },
    },
  });
  assert.equal(active.mintAuthority, "MintAuthority111");
  assert.equal(active.freezeAuthority, null);
});

test("parseMintAccount refuses a missing account, a non-mint, and malformed decimals", () => {
  assert.deepEqual(parseMintAccount(null), {
    exists: false,
    tokenProgram: null,
    decimals: null,
    mintAuthority: null,
    freezeAuthority: null,
  });
  assert.throws(() => parseMintAccount({ owner: "x", data: { parsed: { type: "account" } } }), /mint/);
  assert.throws(
    () =>
      parseMintAccount({
        owner: "x",
        data: { parsed: { type: "mint", info: { decimals: -1 } } },
      }),
    /decimals/,
  );
});

test("fetchMintAuthority reads a mint over JSON-RPC and rejects an RPC error", async () => {
  let request: unknown = null;
  const okFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    request = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          value: {
            owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            data: {
              parsed: {
                type: "mint",
                info: { decimals: 6, mintAuthority: null, freezeAuthority: null },
              },
            },
          },
        },
      }),
    );
  }) as unknown as typeof fetch;

  const parsed = await fetchMintAuthority("NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump", {
    fetchImpl: okFetch,
  });
  assert.equal(parsed.mintAuthority, null);
  assert.equal(parsed.decimals, 6);
  assert.deepEqual(
    (request as { params: unknown[] }).params,
    ["NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump", { encoding: "jsonParsed", commitment: "confirmed" }],
  );

  const errorFetch = (async () =>
    new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 429, message: "too many requests" } }),
    )) as unknown as typeof fetch;
  await assert.rejects(
    () => fetchMintAuthority("NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump", { fetchImpl: errorFetch }),
    /too many requests/,
  );
});

function sampleReport(): AuthorityReport {
  return {
    schemaVersion: AUTHORITY_REPORT_SCHEMA_VERSION,
    generatedAt: "2026-12-15T10:00:00.000Z",
    network: "mainnet-beta",
    rpcEndpoint: "https://api.mainnet-beta.solana.com",
    coingeckoSnapshotGeneratedAt: "2026-12-14T03:00:00.000Z",
    source: "solana-rpc",
    note: "read-only",
    results: [
      {
        mint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
        status: "checked",
        overall: "match",
        mintAuthority: {
          coingeckoActive: false,
          onchainAuthority: null,
          onchainActive: false,
          status: "match",
        },
        freezeAuthority: {
          coingeckoActive: false,
          onchainAuthority: null,
          onchainActive: false,
          status: "match",
        },
        tokenProgram: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
        decimals: 6,
        error: null,
      },
    ],
  };
}

test("parseAuthorityReport accepts a valid report and rejects a bad status", () => {
  const parsed = parseAuthorityReport(sampleReport());
  assert.equal(parsed.results[0]?.overall, "match");

  const broken = sampleReport() as unknown as Record<string, unknown>;
  const results = broken["results"] as Array<Record<string, unknown>>;
  results[0]!["overall"] = "probably";
  assert.throws(() => parseAuthorityReport(broken), /overall/);
});

test("loadAuthorityReport returns null when no check has been run", () => {
  const directory = mkdtempSync(join(tmpdir(), "chum-authority-"));
  assert.equal(loadAuthorityReport(join(directory, "missing.json")), null);

  const path = join(directory, "authorities.json");
  writeFileSync(path, JSON.stringify(sampleReport()), "utf8");
  assert.equal(loadAuthorityReport(path)?.results.length, 1);

  writeFileSync(path, "{}", "utf8");
  assert.throws(() => loadAuthorityReport(path), /schemaVersion/);
});
