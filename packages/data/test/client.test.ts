import assert from "node:assert/strict";
import { test } from "node:test";
import { CoingeckoClient } from "../src/client.js";
import { CoingeckoError, CoingeckoRateLimitError } from "../src/errors.js";
import { buildUrl, parseRetryAfter } from "../src/http.js";
import { normalizeOhlcv, normalizeTokenInfo, toNumber } from "../src/normalize.js";
import type { OhlcvResponse, TokenInfoResponse } from "../src/types.js";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

test("buildUrl skips empty params and keeps the key out of the URL", () => {
  const url = buildUrl("https://pro-api.coingecko.com/api/v3/", "/onchain/networks/solana/new_pools", {
    page: 1,
    include: "base_token,dex",
    empty: undefined,
    blank: "",
  });
  assert.equal(
    url,
    "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/new_pools?page=1&include=base_token%2Cdex",
  );
  assert.ok(!url.includes("api_key"));
});

test("parseRetryAfter understands seconds and HTTP dates", () => {
  const now = Date.parse("2026-12-12T00:00:00.000Z");
  assert.equal(parseRetryAfter("3", now), 3000);
  assert.equal(parseRetryAfter("Sat, 12 Dec 2026 00:00:05 GMT", now), 5000);
  assert.equal(parseRetryAfter(null, now), undefined);
  assert.equal(parseRetryAfter("not-a-date", now), undefined);
});

test("429 is retried after the Retry-After delay", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return json({ status: { error_code: 429, error_message: "rate limited" } }, 429, {
          "retry-after": "2",
        });
      }
      return json({ gecko_says: "(V3) To the Moon!" });
    },
  });

  const result = await client.ping();
  assert.equal(calls, 2);
  assert.equal(result.data.gecko_says, "(V3) To the Moon!");
  assert.equal(sleeps[0], 2000);
  assert.equal(result.provenance.cached, false);
});

test("retries are bounded, and the 429 error is typed", async () => {
  let calls = 0;
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    maxRetries: 2,
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return json({ status: { error_code: 429, error_message: "slow down" } }, 429);
    },
  });

  await assert.rejects(client.ping(), (error: unknown) => {
    assert.ok(error instanceof CoingeckoRateLimitError);
    assert.equal(error.status, 429);
    assert.equal(error.code, 429);
    return true;
  });
  assert.equal(calls, 3, "1 initial attempt + 2 retries");
});

test("4xx errors are not retried", async () => {
  let calls = 0;
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return json({ status: { error_code: 10005, error_message: "plan restricted" } }, 403);
    },
  });

  await assert.rejects(client.usage(), (error: unknown) => {
    assert.ok(error instanceof CoingeckoError);
    assert.equal(error.status, 403);
    assert.equal(error.code, 10005);
    assert.equal(error.retryable, false);
    return true;
  });
  assert.equal(calls, 1);
});

test("a cache hit costs no HTTP request and is labelled as cached", async () => {
  let calls = 0;
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return json({
        data: {
          id: "solana_X",
          type: "token",
          attributes: {
            address: "X",
            name: "Test",
            symbol: "TST",
            decimals: 6,
            mint_authority: "no",
            freeze_authority: "no",
            holders: { count: 10, distribution_percentage: { top_10: "12.5" } },
          },
        },
      });
    },
  });

  const first = await client.getTokenInfo({ address: "X" });
  const second = await client.getTokenInfo({ address: "X" });

  assert.equal(calls, 1);
  assert.equal(first.provenance.cached, false);
  assert.equal(second.provenance.cached, true);
  assert.equal(second.provenance.fetchedAt, first.provenance.fetchedAt);
  assert.equal(second.data.data.attributes.name, "Test");
});

test("fresh:true bypasses the cache", async () => {
  let calls = 0;
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return json({
        data: { id: "solana_X", type: "token", attributes: { address: "X", name: "N", symbol: "S", decimals: 6 } },
      });
    },
  });

  await client.getTokenInfo({ address: "X" });
  await client.getTokenInfo({ address: "X" }, { fresh: true });
  assert.equal(calls, 2);
});

test("concurrent identical calls share one request", async () => {
  let calls = 0;
  const client = new CoingeckoClient({
    apiKey: "test-key",
    useDiskCache: false,
    minIntervalMs: 0,
    fetchImpl: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return json({
        data: { id: "solana_X", type: "token", attributes: { address: "X", name: "N", symbol: "S", decimals: 6 } },
      });
    },
  });

  await Promise.all([
    client.getTokenInfo({ address: "X" }),
    client.getTokenInfo({ address: "X" }),
    client.getTokenInfo({ address: "X" }),
  ]);
  assert.equal(calls, 1);
});

test("normalization never turns missing values into zero", () => {
  assert.equal(toNumber(""), null);
  assert.equal(toNumber("unknown"), null);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber("0"), 0);
  assert.equal(toNumber("1.25"), 1.25);

  const response = {
    data: {
      id: "solana_X",
      type: "token",
      attributes: {
        address: "X",
        name: "N",
        symbol: "S",
        decimals: 6,
        mint_authority: "yes",
        freeze_authority: "no",
        is_honeypot: "unknown",
        holders: { count: 5 },
      },
    },
  } as unknown as TokenInfoResponse;

  const info = normalizeTokenInfo(response);
  assert.equal(info.mintAuthorityActive, true);
  assert.equal(info.freezeAuthorityActive, false);
  assert.equal(info.isHoneypot, "unknown");
  assert.equal(info.top10HolderPct, null, "missing distribution must stay null");
});

test("OHLCV rows are validated and sorted oldest first", () => {
  const response = {
    data: {
      id: "x",
      type: "ohlcv_request_response",
      attributes: {
        ohlcv_list: [
          [200, 2, 3, 1, 2.5, 10],
          [100, 1, 2, 0.5, 1.5, 5],
          [300, 1, 2],
          [400, Number.NaN, 2, 1, 1, 1],
        ],
      },
    },
    meta: {
      base: { name: "Base", symbol: "B", coingecko_coin_id: null, address: "b" },
      quote: { name: "Quote", symbol: "Q", coingecko_coin_id: null, address: "q" },
    },
  } as unknown as OhlcvResponse;

  const ohlcv = normalizeOhlcv(response);
  assert.equal(ohlcv.candles.length, 2);
  assert.equal(ohlcv.dropped, 2);
  assert.deepEqual(
    ohlcv.candles.map((c) => c.timestamp),
    [100, 200],
  );
});
