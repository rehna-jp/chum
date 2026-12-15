/**
 * Live price feed for Live rooms — spec 6.5.
 *
 * One poller serves every live room on a server: a single
 * `GET /onchain/simple/networks/{network}/token_price/{addresses}` call covers
 * all advertised mints, so the request rate is one call per poll interval no
 * matter how many rooms exist. Marks are computed by the pure TWAP in
 * `@chum/core`; this file only collects real observations.
 *
 * What makes it safe for a live game:
 * - A poll calls Coingecko at most every `pollMs` (minimum 1s), and the HTTP
 *   layer already spaces requests and honours `Retry-After`.
 * - Repeated failures back off exponentially (capped at 60s) instead of
 *   hammering a rate-limited API. Old samples are left in place; the TWAP
 *   reports them as stale, so a stalled feed can never look like a flat market.
 * - Responses are cached for exactly one poll interval (`ttlMs`), so a manual
 *   refresh or a second reader cannot multiply live calls.
 * - A missing or unparseable price adds no sample. There is no carry-forward
 *   inside the feed; the room decides what to do with an unavailable mark.
 */

import {
  DEFAULT_TWAP_MIN_SAMPLES,
  DEFAULT_TWAP_WINDOW_MS,
  computeTwap,
  type PriceSample,
  type TwapResult,
} from "@chum/core";
import type { CallOptions } from "./client.js";
import { normalizeTokenPrice } from "./normalize.js";
import type { Result, SimpleTokenPriceResponse } from "./types.js";

/** Stamped on every live mark so a polled price is never mistaken for a replay one. */
export const LIVE_PRICE_SOURCE = "coingecko:live-twap";

export const DEFAULT_LIVE_POLL_MS = 3_000;
/** Below one second the poller would only spend rate-limit budget for no gain. */
export const MIN_LIVE_POLL_MS = 1_000;
export const MAX_LIVE_BACKOFF_MS = 60_000;
export const LIVE_COINGECKO_ENDPOINT = "/onchain/simple/networks/{network}/token_price/{addresses}";

/** The slice of `CoingeckoClient` this feed needs; keeps tests free of HTTP. */
export interface LivePriceClient {
  getTokenPrice(
    params: {
      addresses: string | string[];
      network?: string;
      includeMarketCap?: boolean;
      include24hrVol?: boolean;
      include24hrPriceChange?: boolean;
      includeTotalReserveInUsd?: boolean;
    },
    options?: CallOptions,
  ): Promise<Result<SimpleTokenPriceResponse>>;
}

export interface LivePriceSample extends PriceSample {
  mint: string;
}

export interface LivePollResult {
  ok: boolean;
  skipped: boolean;
  reason: "in_flight" | "backoff" | "interval" | null;
  atMs: number;
  /** Mints with a usable price in this response. */
  priced: string[];
  /** Mints the response did not price. Their previous samples remain, and age. */
  missing: string[];
  error: string | null;
}

export interface LiveFeedConfig {
  pollMs: number;
  windowMs: number;
  minSamples: number;
  maxStalenessMs: number;
}

export interface LiveFeedHealth extends LiveFeedConfig {
  running: boolean;
  mints: string[];
  lastAttemptAtMs: number | null;
  lastSuccessAtMs: number | null;
  consecutiveFailures: number;
  /** Backoff deadline; polls before it are skipped. */
  nextAttemptAtMs: number | null;
  lastError: string | null;
}

export interface LiveMintStatus {
  mint: string;
  sampleCount: number;
  newestSampleAtMs: number | null;
  newestPriceUsd: number | null;
  lastError: string | null;
}

export interface LivePriceFeedOptions {
  client: LivePriceClient;
  mints: readonly string[];
  pollMs?: number;
  windowMs?: number;
  minSamples?: number;
  /** Defaults to three missed polls, but never less than 6s. */
  maxStalenessMs?: number;
  now?: () => number;
  log?: (line: string) => void;
  /** Invoked after each non-skipped poll completes (success or failure). */
  onPoll?: (result: LivePollResult) => void;
}

function clampPollMs(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError("pollMs must be a finite number");
  return Math.max(MIN_LIVE_POLL_MS, Math.round(value));
}

function uniqueMints(mints: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of mints) {
    const mint = raw.trim();
    if (mint.length === 0) continue;
    if (seen.has(mint)) continue;
    seen.add(mint);
    out.push(mint);
  }
  if (out.length === 0) throw new RangeError("LivePriceFeed needs at least one mint");
  return out;
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}

function backoffFor(failures: number, pollMs: number): number {
  const raw = pollMs * 2 ** Math.max(0, failures - 1);
  return Math.min(MAX_LIVE_BACKOFF_MS, Math.round(raw));
}

export class LivePriceFeed {
  readonly mints: readonly string[];
  readonly config: LiveFeedConfig;
  readonly #client: LivePriceClient;
  readonly #now: () => number;
  readonly #log: (line: string) => void;
  readonly #onPoll: ((result: LivePollResult) => void) | undefined;
  readonly #listeners = new Set<(result: LivePollResult) => void>();
  readonly #samples = new Map<string, LivePriceSample[]>();
  readonly #mintErrors = new Map<string, string>();

  #timer: ReturnType<typeof setTimeout> | null = null;
  #running = false;
  #inFlight = false;
  #lastAttemptAtMs: number | null = null;
  #lastSuccessAtMs: number | null = null;
  #consecutiveFailures = 0;
  #nextAttemptAtMs: number | null = null;
  #lastError: string | null = null;

  constructor(options: LivePriceFeedOptions) {
    this.mints = uniqueMints(options.mints);
    const pollMs = clampPollMs(options.pollMs ?? DEFAULT_LIVE_POLL_MS);
    const windowMs = options.windowMs ?? DEFAULT_TWAP_WINDOW_MS;
    const minSamples = options.minSamples ?? DEFAULT_TWAP_MIN_SAMPLES;
    if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError("windowMs must be positive");
    if (!Number.isInteger(minSamples) || minSamples < 1) {
      throw new RangeError("minSamples must be an integer >= 1");
    }
    const maxStalenessMs =
      options.maxStalenessMs ?? Math.max(pollMs * 3, 6_000);
    if (!Number.isFinite(maxStalenessMs) || maxStalenessMs <= 0) {
      throw new RangeError("maxStalenessMs must be positive");
    }

    this.config = { pollMs, windowMs, minSamples, maxStalenessMs };
    this.#client = options.client;
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
    this.#onPoll = options.onPoll;
    for (const mint of this.mints) this.#samples.set(mint, []);
  }

  get running(): boolean {
    return this.#running;
  }

  /** Registers a callback invoked after each non-skipped poll completes. */
  subscribe(listener: (result: LivePollResult) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Starts the poll loop. Safe to call twice. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.#runLoopTick();
  }

  stop(): void {
    this.#running = false;
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  async #runLoopTick(): Promise<void> {
    if (!this.#running) return;
    try {
      await this.pollOnce();
    } catch (error: unknown) {
      this.#log(`[chum] live poll crashed: ${errorText(error)}`);
    }
    if (!this.#running) return;
    const delayMs =
      this.#nextAttemptAtMs !== null
        ? Math.max(this.config.pollMs, this.#nextAttemptAtMs - this.#now())
        : this.config.pollMs;
    const timer = setTimeout(() => {
      this.#timer = null;
      void this.#runLoopTick();
    }, delayMs);
    // Never hold a process open just to poll prices.
    timer.unref?.();
    this.#timer = timer;
  }

  /**
   * Fetches one observation set. Returns `skipped` when an interval is still
   * running, a backoff is active, or a request is already in flight.
   */
  async pollOnce(options: { force?: boolean } = {}): Promise<LivePollResult> {
    const now = this.#now();
    if (this.#inFlight) {
      return { ok: false, skipped: true, reason: "in_flight", atMs: now, priced: [], missing: [], error: null };
    }
    if (
      this.#nextAttemptAtMs !== null &&
      now < this.#nextAttemptAtMs
    ) {
      return {
        ok: false,
        skipped: true,
        reason: "backoff",
        atMs: now,
        priced: [],
        missing: [],
        error: this.#lastError,
      };
    }
    if (
      options.force !== true &&
      this.#lastAttemptAtMs !== null &&
      now - this.#lastAttemptAtMs < this.config.pollMs
    ) {
      return {
        ok: false,
        skipped: true,
        reason: "interval",
        atMs: now,
        priced: [],
        missing: [],
        error: null,
      };
    }

    this.#inFlight = true;
    this.#lastAttemptAtMs = now;
    try {
      const result = await this.#client.getTokenPrice(
        {
          addresses: [...this.mints],
          includeTotalReserveInUsd: true,
          include24hrPriceChange: true,
        },
        // Cache for exactly one poll interval: two readers in the same tick
        // share one HTTP response, and the next tick always asks for fresh data.
        { ttlMs: this.config.pollMs },
      );

      const parsedFetchedAt = result.provenance.cached
        ? Date.parse(result.provenance.fetchedAt)
        : Number.NaN;
      const sampleAtMs = Number.isFinite(parsedFetchedAt) ? parsedFetchedAt : now;

      const priced: string[] = [];
      const missing: string[] = [];
      for (const mint of this.mints) {
        const normalized = normalizeTokenPrice(result.data, mint);
        if (normalized.priceUsd === null || normalized.priceUsd <= 0) {
          missing.push(mint);
          this.#mintErrors.set(
            mint,
            "Coingecko returned no usable price for this mint in the latest poll.",
          );
          continue;
        }
        priced.push(mint);
        this.#mintErrors.delete(mint);
        this.#append({
          mint,
          priceUsd: normalized.priceUsd,
          liquidityUsd:
            normalized.totalReserveUsd !== null && normalized.totalReserveUsd > 0
              ? normalized.totalReserveUsd
              : null,
          atMs: sampleAtMs,
        });
      }

      this.#lastSuccessAtMs = sampleAtMs;
      this.#consecutiveFailures = 0;
      this.#nextAttemptAtMs = null;
      this.#lastError = null;
      const pollResult: LivePollResult = {
        ok: priced.length > 0,
        skipped: false,
        reason: null,
        atMs: sampleAtMs,
        priced,
        missing,
        error: null,
      };
      this.#notifyPoll(pollResult);
      return pollResult;
    } catch (error) {
      const message = errorText(error);
      this.#consecutiveFailures += 1;
      this.#lastError = message;
      this.#nextAttemptAtMs = now + backoffFor(this.#consecutiveFailures, this.config.pollMs);
      this.#log(
        `[chum] live poll failed (${this.#consecutiveFailures} in a row): ${message}; ` +
          `next attempt in ${backoffFor(this.#consecutiveFailures, this.config.pollMs)}ms`,
      );
      const pollResult: LivePollResult = {
        ok: false,
        skipped: false,
        reason: null,
        atMs: now,
        priced: [],
        missing: [...this.mints],
        error: message,
      };
      this.#notifyPoll(pollResult);
      return pollResult;
    } finally {
      this.#inFlight = false;
    }
  }

  /** TWAP for one mint. Never returns a price when the window cannot support one. */
  mark(mint: string, nowMs: number = this.#now()): TwapResult {
    return computeTwap(this.#samples.get(mint) ?? [], {
      windowMs: this.config.windowMs,
      minSamples: this.config.minSamples,
      nowMs,
      maxStalenessMs: this.config.maxStalenessMs,
    });
  }

  samples(mint: string): readonly LivePriceSample[] {
    return [...(this.#samples.get(mint) ?? [])];
  }

  status(mint: string): LiveMintStatus {
    const samples = this.#samples.get(mint) ?? [];
    const newest = samples[samples.length - 1] ?? null;
    return {
      mint,
      sampleCount: samples.length,
      newestSampleAtMs: newest?.atMs ?? null,
      newestPriceUsd: newest?.priceUsd ?? null,
      lastError: this.#mintErrors.get(mint) ?? null,
    };
  }

  health(): LiveFeedHealth {
    return {
      ...this.config,
      running: this.running,
      mints: [...this.mints],
      lastAttemptAtMs: this.#lastAttemptAtMs,
      lastSuccessAtMs: this.#lastSuccessAtMs,
      consecutiveFailures: this.#consecutiveFailures,
      nextAttemptAtMs: this.#nextAttemptAtMs,
      lastError: this.#lastError,
    };
  }

  #notifyPoll(result: LivePollResult): void {
    if (this.#onPoll !== undefined) {
      try {
        this.#onPoll(result);
      } catch (error: unknown) {
        this.#log(`[chum] live onPoll listener failed: ${errorText(error)}`);
      }
    }
    for (const listener of this.#listeners) {
      try {
        listener(result);
      } catch (error: unknown) {
        this.#log(`[chum] live listener failed: ${errorText(error)}`);
      }
    }
  }

  #append(sample: LivePriceSample): void {
    const list = this.#samples.get(sample.mint);
    if (list === undefined) return;
    list.push(sample);
    // Bound memory: keep three TWAP windows of observations.
    const cutoff = sample.atMs - Math.max(this.config.windowMs * 3, this.config.pollMs * 10);
    while (list.length > 0 && list[0] !== undefined && list[0].atMs < cutoff) {
      list.shift();
    }
  }
}

/** Builds the feed lazily so a server without a Coingecko key never starts one. */
export function createLivePriceFeed(options: LivePriceFeedOptions): LivePriceFeed {
  return new LivePriceFeed(options);
}
