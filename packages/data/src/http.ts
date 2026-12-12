import { CoingeckoError, CoingeckoRateLimitError, parseErrorBody } from "./errors.js";

export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    signal: AbortSignal | undefined;
  },
) => Promise<Response>;

export type QueryValue = string | number | boolean | undefined | null;

export interface RetryEvent {
  attempt: number;
  delayMs: number;
  status: number | undefined;
  reason: string;
}

export interface TransportOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Retries *after* the first attempt. 0 disables retrying. */
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  /** Minimum spacing between requests, so we stay under the plan's RPM. */
  minIntervalMs?: number;
  onRetry?: (event: RetryEvent) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export const DEFAULT_BASE_URL = "https://pro-api.coingecko.com/api/v3";

/**
 * Coingecko Pro: 500 RPM on the Analyst plan, i.e. one request every 120 ms.
 * A small extra margin keeps us under the limit even with clock jitter.
 */
const DEFAULT_MIN_INTERVAL_MS = 150;

export function buildUrl(baseUrl: string, path: string, query: Record<string, QueryValue> = {}): string {
  const url = new URL(baseUrl.replace(/\/+$/, "") + path);
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null || raw === "") continue;
    url.searchParams.set(key, String(raw));
  }
  return url.toString();
}

/** Parses `Retry-After` (delta seconds or HTTP date). Returns undefined when absent/invalid. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (trimmed.length === 0) return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Thin HTTP layer: key auth header, request spacing, timeout, and retries for
 * 429/5xx with `Retry-After` support. It knows nothing about caching or shapes.
 */
export class HttpTransport {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  readonly #baseRetryDelayMs: number;
  readonly #maxRetryDelayMs: number;
  readonly #minIntervalMs: number;
  readonly #onRetry: ((event: RetryEvent) => void) | undefined;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;

  #gate: Promise<void> = Promise.resolve();
  #nextEarliest = 0;
  #requestCount = 0;

  constructor(options: TransportOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error("HttpTransport requires a non-empty API key");
    }
    this.apiKey = options.apiKey.trim();
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.#fetch = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.#timeoutMs = options.timeoutMs ?? 20_000;
    this.#maxRetries = options.maxRetries ?? 3;
    this.#baseRetryDelayMs = options.baseRetryDelayMs ?? 1_000;
    this.#maxRetryDelayMs = options.maxRetryDelayMs ?? 30_000;
    this.#minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.#onRetry = options.onRetry;
    this.#sleep = options.sleep ?? realSleep;
    this.#now = options.now ?? Date.now;

    if (typeof this.#fetch !== "function") {
      throw new Error("No fetch implementation available. Node 20+ ships a global fetch.");
    }
  }

  /** Number of HTTP requests actually sent (retries included, cache hits excluded). */
  get requestCount(): number {
    return this.#requestCount;
  }

  /** Serializes callers and enforces the minimum gap between requests. */
  async #waitForSlot(): Promise<void> {
    const previous = this.#gate;
    let release!: () => void;
    this.#gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const wait = this.#nextEarliest - this.#now();
      if (wait > 0) await this.#sleep(wait);
      this.#nextEarliest = this.#now() + this.#minIntervalMs;
    } finally {
      release();
    }
  }

  #retryDelay(attempt: number, retryAfterMs: number | undefined): number {
    const exponential = this.#baseRetryDelayMs * 2 ** attempt;
    const withJitter = exponential * (0.8 + Math.random() * 0.4);
    const capped = Math.min(this.#maxRetryDelayMs, Math.max(withJitter, retryAfterMs ?? 0));
    return Math.round(capped);
  }

  async request<T>(
    path: string,
    query: Record<string, QueryValue> = {},
    options: { signal?: AbortSignal | undefined } = {},
  ): Promise<{ body: T; fetchedAt: number; url: string }> {
    const url = buildUrl(this.baseUrl, path, query);

    for (let attempt = 0; ; attempt += 1) {
      await this.#waitForSlot();

      const timeoutSignal = AbortSignal.timeout(this.#timeoutMs);
      const signal =
        options.signal === undefined ? timeoutSignal : AbortSignal.any([options.signal, timeoutSignal]);

      let response: Response;
      try {
        this.#requestCount += 1;
        response = await this.#fetch(url, {
          method: "GET",
          headers: {
            accept: "application/json",
            "x-cg-pro-api-key": this.apiKey,
          },
          signal,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < this.#maxRetries) {
          const delayMs = this.#retryDelay(attempt, undefined);
          this.#onRetry?.({ attempt: attempt + 1, delayMs, status: undefined, reason: `network: ${message}` });
          await this.#sleep(delayMs);
          continue;
        }
        throw new CoingeckoError({ message: `Coingecko request failed: ${message}`, url, cause: error });
      }

      if (response.ok) {
        const text = await response.text();
        try {
          return { body: JSON.parse(text) as T, fetchedAt: this.#now(), url };
        } catch (error) {
          throw new CoingeckoError({
            message: `Coingecko returned non-JSON for ${path}`,
            status: response.status,
            url,
            body: text.slice(0, 500),
            cause: error,
          });
        }
      }

      const rawBody = await response.text();
      let parsedBody: unknown = rawBody;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        // Keep the raw text; some gateway errors are plain text.
      }
      const { code, message } = parseErrorBody(parsedBody);
      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterMs = parseRetryAfter(retryAfterHeader, this.#now());
      const retryable = response.status === 429 || response.status >= 500;

      if (retryable && attempt < this.#maxRetries) {
        const delayMs = this.#retryDelay(attempt, retryAfterMs);
        this.#onRetry?.({
          attempt: attempt + 1,
          delayMs,
          status: response.status,
          reason: message ?? `HTTP ${response.status}`,
        });
        await this.#sleep(delayMs);
        continue;
      }

      const errorMessage =
        `Coingecko ${response.status} on ${path}` +
        (code === undefined ? "" : ` (error_code ${code})`) +
        (message === undefined ? "" : `: ${message}`);

      const init = {
        message: errorMessage,
        status: response.status,
        code,
        url,
        retryAfterMs,
        body: parsedBody,
      };

      if (response.status === 429) throw new CoingeckoRateLimitError(init);
      throw new CoingeckoError(init);
    }
  }
}
