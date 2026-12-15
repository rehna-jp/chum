import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LIVE_PRICE_SOURCE,
  LivePriceFeed,
  MIN_LIVE_POLL_MS,
  type LivePriceClient,
} from "../src/index.js";
import type { CallOptions } from "../src/client.js";
import type { Result, SimpleTokenPriceResponse } from "../src/types.js";

const MINT_A = "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const MINT_B = "MintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

function priceResponse(
  prices: Record<string, string | null>,
  reserves: Record<string, string | null> = {},
): SimpleTokenPriceResponse {
  return {
    data: {
      id: "solana",
      type: "simple_token_price",
      attributes: {
        token_prices: prices as Record<string, string>,
        total_reserve_in_usd: reserves as Record<string, string>,
      },
    },
  };
}

interface Call {
  params: Parameters<LivePriceClient["getTokenPrice"]>[0];
  options: CallOptions | undefined;
}

function fakeClient(
  respond: (call: Call) => Promise<Result<SimpleTokenPriceResponse>>,
): LivePriceClient & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async getTokenPrice(params, options) {
      const call = { params, options };
      calls.push(call);
      return respond(call);
    },
  };
}

function result(body: SimpleTokenPriceResponse): Result<SimpleTokenPriceResponse> {
  return {
    data: body,
    provenance: {
      source: "coingecko",
      endpoint: "/onchain/simple/networks/{network}/token_price/{addresses}",
      url: "https://example.test/token_price",
      cached: false,
      fetchedAt: new Date(0).toISOString(),
      cacheAgeMs: 0,
    },
  };
}

function makeFeed(client: LivePriceClient, now: () => number, mints = [MINT_A]) {
  return new LivePriceFeed({
    client,
    mints,
    pollMs: 3_000,
    windowMs: 15_000,
    minSamples: 3,
    now,
  });
}

describe("LivePriceFeed", () => {
  it("clamps the poll interval so a live room cannot hammer the API", () => {
    const client = fakeClient(async () => result(priceResponse({ [MINT_A]: "1" })));
    const feed = new LivePriceFeed({ client, mints: [MINT_A], pollMs: 10 });
    assert.equal(feed.config.pollMs, MIN_LIVE_POLL_MS);
  });

  it("rejects an empty mint list", () => {
    const client = fakeClient(async () => result(priceResponse({})));
    assert.throws(() => new LivePriceFeed({ client, mints: [] }), /at least one mint/);
  });

  it("dedupes mints and requests them in one batched call", async () => {
    const client = fakeClient(async () =>
      result(priceResponse({ [MINT_A]: "1", [MINT_B]: "2" }, { [MINT_A]: "1000", [MINT_B]: "2000" })),
    );
    const feed = new LivePriceFeed({ client, mints: [MINT_A, MINT_A, MINT_B], pollMs: 3_000 });
    assert.deepEqual(feed.mints, [MINT_A, MINT_B]);

    await feed.pollOnce({ force: true });
    assert.equal(client.calls.length, 1);
    assert.deepEqual(client.calls[0]?.params.addresses, [MINT_A, MINT_B]);
    assert.equal(client.calls[0]?.params.includeTotalReserveInUsd, true);
    // Cached for exactly one poll interval, so two readers share one HTTP call.
    assert.equal(client.calls[0]?.options?.ttlMs, 3_000);
  });

  it("reports warming_up until the TWAP window has enough observations", async () => {
    let now = 1_000_000;
    const client = fakeClient(async () => result(priceResponse({ [MINT_A]: "1" })));
    const feed = makeFeed(client, () => now);

    await feed.pollOnce({ force: true });
    const first = feed.mark(MINT_A);
    assert.equal(first.ok, false);
    if (!first.ok) assert.equal(first.reason, "warming_up");

    now += 3_000;
    await feed.pollOnce({ force: true });
    now += 3_000;
    await feed.pollOnce({ force: true });

    const mark = feed.mark(MINT_A);
    assert.equal(mark.ok, true);
    if (!mark.ok) return;
    assert.equal(mark.sampleCount, 3);
    assert.equal(mark.priceUsd, 1);
    assert.equal(mark.liquidityUsd, null);
  });

  it("uses the minimum reserve observed in the window", async () => {
    let now = 1_000_000;
    const reserves = ["5000", "3000", "4000"];
    let call = 0;
    const client = fakeClient(async () =>
      result(priceResponse({ [MINT_A]: "1" }, { [MINT_A]: reserves[call++] ?? "4000" })),
    );
    const feed = makeFeed(client, () => now);
    for (let index = 0; index < 3; index += 1) {
      await feed.pollOnce({ force: true });
      now += 3_000;
    }
    const mark = feed.mark(MINT_A);
    assert.equal(mark.ok, true);
    if (!mark.ok) return;
    assert.equal(mark.liquidityUsd, 3_000);
  });

  it("adds no sample when Coingecko omits a mint's price", async () => {
    let now = 1_000_000;
    const client = fakeClient(async () =>
      result(priceResponse({ [MINT_A]: "1", [MINT_B]: null })),
    );
    const feed = makeFeed(client, () => now, [MINT_A, MINT_B]);

    const poll = await feed.pollOnce({ force: true });
    assert.deepEqual(poll.priced, [MINT_A]);
    assert.deepEqual(poll.missing, [MINT_B]);
    assert.equal(feed.samples(MINT_B).length, 0);
    assert.match(feed.status(MINT_B).lastError ?? "", /no usable price/);
    assert.equal(feed.status(MINT_A).lastError, null);
  });

  it("does not carry the last price forward when the feed stalls", async () => {
    let now = 1_000_000;
    const client = fakeClient(async () => result(priceResponse({ [MINT_A]: "2" })));
    const feed = makeFeed(client, () => now);
    for (let index = 0; index < 3; index += 1) {
      await feed.pollOnce({ force: true });
      now += 3_000;
    }
    const fresh = feed.mark(MINT_A);
    assert.equal(fresh.ok, true);

    now += feed.config.maxStalenessMs + 1;
    const stale = feed.mark(MINT_A);
    assert.equal(stale.ok, false);
    if (stale.ok) return;
    assert.equal(stale.reason, "stale");
  });

  it("backs off exponentially after a failure instead of hammering", async () => {
    let now = 1_000_000;
    let fail = true;
    const client = fakeClient(async () => {
      if (fail) throw new Error("Coingecko 429 on /token_price");
      return result(priceResponse({ [MINT_A]: "1" }));
    });
    const feed = makeFeed(client, () => now);

    const first = await feed.pollOnce({ force: true });
    assert.equal(first.ok, false);
    assert.match(first.error ?? "", /429/);
    const health = feed.health();
    assert.equal(health.consecutiveFailures, 1);
    assert.equal(health.nextAttemptAtMs, now + 3_000);

    const skipped = await feed.pollOnce({ force: true });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, "backoff");
    assert.equal(client.calls.length, 1, "a backoff must not send another request");

    now += 3_000;
    fail = false;
    const recovered = await feed.pollOnce({ force: true });
    assert.equal(recovered.ok, true);
    assert.equal(feed.health().consecutiveFailures, 0);
    assert.equal(feed.health().nextAttemptAtMs, null);
  });

  it("skips polls that arrive before the interval has elapsed", async () => {
    let now = 1_000_000;
    const client = fakeClient(async () => result(priceResponse({ [MINT_A]: "1" })));
    const feed = makeFeed(client, () => now);

    await feed.pollOnce();
    const second = await feed.pollOnce();
    assert.equal(second.skipped, true);
    assert.equal(second.reason, "interval");
    assert.equal(client.calls.length, 1);

    now += 3_000;
    await feed.pollOnce();
    assert.equal(client.calls.length, 2);
  });

  it("keeps only the recent window of samples in memory", async () => {
    let now = 1_000_000;
    const client = fakeClient(async () => result(priceResponse({ [MINT_A]: "1" })));
    const feed = makeFeed(client, () => now);
    for (let index = 0; index < 20; index += 1) {
      await feed.pollOnce({ force: true });
      now += 3_000;
    }
    assert.ok(feed.samples(MINT_A).length < 20, "old observations should be pruned");
    assert.ok(feed.samples(MINT_A).length >= 3);
  });

  it("stamps live marks with a source distinct from replay", () => {
    assert.equal(LIVE_PRICE_SOURCE, "coingecko:live-twap");
  });

  it("notifies subscribers on completed polls and preserves cached fetch timestamps", async () => {
    let now = 1_000_000;
    const cachedFetchedAt = new Date(998_500).toISOString();
    const client: LivePriceClient = {
      async getTokenPrice() {
        return {
          data: priceResponse({ [MINT_A]: "1.5" }, { [MINT_A]: "90000" }),
          provenance: {
            source: "coingecko",
            endpoint: "/onchain/simple/networks/{network}/token_price/{addresses}",
            url: "https://example.test/token_price",
            cached: true,
            fetchedAt: cachedFetchedAt,
            cacheAgeMs: 1_500,
          },
        };
      },
    };

    const feed = makeFeed(client, () => now);
    const seen: boolean[] = [];
    const unsubscribe = feed.subscribe((poll) => {
      seen.push(poll.ok);
    });

    await feed.pollOnce({ force: true });
    assert.deepEqual(seen, [true]);
    assert.equal(feed.samples(MINT_A)[0]?.atMs, 998_500);

    unsubscribe();
    now += 3_000;
    await feed.pollOnce({ force: true });
    assert.equal(seen.length, 1);
  });
});
