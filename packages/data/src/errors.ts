import type { CoingeckoErrorBody } from "./types.js";

export interface CoingeckoErrorInit {
  message: string;
  status?: number | undefined;
  code?: number | undefined;
  url?: string | undefined;
  retryAfterMs?: number | undefined;
  body?: unknown;
  cause?: unknown;
}

export class CoingeckoError extends Error {
  readonly status: number | undefined;
  readonly code: number | undefined;
  readonly url: string | undefined;
  readonly retryAfterMs: number | undefined;
  readonly body: unknown;

  constructor(init: CoingeckoErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "CoingeckoError";
    this.status = init.status;
    this.code = init.code;
    this.url = init.url;
    this.retryAfterMs = init.retryAfterMs;
    this.body = init.body;
  }

  /** 429s and 5xx are worth retrying; bad keys and bad parameters are not. */
  get retryable(): boolean {
    if (this.status === 429) return true;
    if (this.status !== undefined && this.status >= 500) return true;
    return false;
  }
}

/** A 429, or a 4xx/5xx after the retry budget is spent. */
export class CoingeckoRateLimitError extends CoingeckoError {
  constructor(init: CoingeckoErrorInit) {
    super(init);
    this.name = "CoingeckoRateLimitError";
  }
}

export class MissingApiKeyError extends Error {
  constructor() {
    super(
      "COINGECKO_API_KEY is not set. Copy .env.example to .env and add your Coingecko Pro key. " +
        "The key is read from the server environment only and is never printed.",
    );
    this.name = "MissingApiKeyError";
  }
}

/**
 * Thrown when Coingecko returns a well-formed response that is missing the field
 * we need. We never substitute a fabricated price, so callers must handle this.
 */
export class CoingeckoDataError extends Error {
  readonly endpoint: string;
  readonly detail: string;

  constructor(endpoint: string, detail: string) {
    super(`Coingecko response for ${endpoint} is unusable: ${detail}`);
    this.name = "CoingeckoDataError";
    this.endpoint = endpoint;
    this.detail = detail;
  }
}

export function parseErrorBody(body: unknown): { code?: number; message?: string } {
  if (typeof body !== "object" || body === null) return {};
  const b = body as CoingeckoErrorBody;
  const code = b.status?.error_code;
  const message = b.status?.error_message ?? b.error ?? b.message;
  return {
    ...(typeof code === "number" ? { code } : {}),
    ...(typeof message === "string" && message.length > 0 ? { message } : {}),
  };
}
