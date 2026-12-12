import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface CacheEntry<T> {
  value: T;
  /** Epoch ms of the successful fetch that produced this value. */
  fetchedAt: number;
  /** Epoch ms after which the entry is stale. */
  expiresAt: number;
}

export interface Cache {
  get<T>(key: string): Promise<CacheEntry<T> | undefined>;
  set<T>(key: string, entry: CacheEntry<T>): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * In-memory cache for a single process. Values are stored by reference, so
 * callers must treat what they get back as read-only.
 */
export class MemoryCache implements Cache {
  readonly #entries = new Map<string, CacheEntry<unknown>>();
  readonly #maxEntries: number;

  constructor(options: { maxEntries?: number } = {}) {
    this.#maxEntries = options.maxEntries ?? 500;
  }

  get<T>(key: string): Promise<CacheEntry<T> | undefined> {
    const entry = this.#entries.get(key);
    if (!entry) return Promise.resolve(undefined);
    if (entry.expiresAt <= Date.now()) {
      this.#entries.delete(key);
      return Promise.resolve(undefined);
    }
    return Promise.resolve(entry as CacheEntry<T>);
  }

  set<T>(key: string, entry: CacheEntry<T>): Promise<void> {
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done) break;
      this.#entries.delete(oldest.value);
    }
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.#entries.delete(key);
    return Promise.resolve();
  }
}

/**
 * One JSON file per cache key. Survives process restarts so a demo can run on
 * cached real data, and so Replay scenarios can be exported from here.
 *
 * Files are written via a temp file + rename so a crash cannot leave a truncated
 * JSON file behind.
 */
export class FileCache implements Cache {
  readonly #dir: string;
  readonly #prefix: string;

  constructor(dir: string, options: { prefix?: string } = {}) {
    this.#dir = dir;
    this.#prefix = options.prefix ?? "";
  }

  #path(key: string): string {
    const hash = createHash("sha256").update(key).digest("hex");
    return join(this.#dir, `${this.#prefix}${hash}.json`);
  }

  async get<T>(key: string): Promise<CacheEntry<T> | undefined> {
    const path = this.#path(key);
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      return undefined;
    }
    try {
      const parsed = JSON.parse(raw) as CacheEntry<T> & { key?: string };
      if (typeof parsed?.expiresAt !== "number" || typeof parsed?.fetchedAt !== "number") {
        return undefined;
      }
      if (parsed.expiresAt <= Date.now()) {
        await this.delete(key);
        return undefined;
      }
      return parsed;
    } catch {
      // A corrupt cache file must never break a fetch: drop it and refetch.
      await this.delete(key);
      return undefined;
    }
  }

  async set<T>(key: string, entry: CacheEntry<T>): Promise<void> {
    const path = this.#path(key);
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify({ key, ...entry }), "utf8");
    await rename(tmp, path);
  }

  async delete(key: string): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(this.#path(key), { force: true });
  }
}

/** Checks memory first, then disk. Writes go to both. */
export class TieredCache implements Cache {
  readonly #layers: Cache[];

  constructor(layers: Cache[]) {
    this.#layers = layers;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | undefined> {
    for (let i = 0; i < this.#layers.length; i += 1) {
      const layer = this.#layers[i];
      if (!layer) continue;
      const entry = await layer.get<T>(key);
      if (entry) {
        // Warm the faster layers ahead of this one.
        for (let j = 0; j < i; j += 1) {
          await this.#layers[j]?.set(key, entry);
        }
        return entry;
      }
    }
    return undefined;
  }

  async set<T>(key: string, entry: CacheEntry<T>): Promise<void> {
    await Promise.all(this.#layers.map((layer) => layer.set(key, entry)));
  }

  async delete(key: string): Promise<void> {
    await Promise.all(this.#layers.map((layer) => layer.delete(key)));
  }
}
