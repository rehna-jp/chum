/**
 * Loads the cached Replay scenarios once at boot and turns them into the
 * public descriptors plus a fresh `ReplayPlayback` per room.
 *
 * Every file is validated by `@chum/data` before the server can start: a
 * corrupted cache stops the process instead of serving a plausible chart. There
 * is no live price source in Replay mode, so a missing scenario can only be
 * reported, never papered over.
 */

import { ReplayPlayback } from "@chum/core";
import {
  REPLAY_DIR,
  listReplayScenarios,
  type ParsedReplayScenario,
  type ReplayScenarioFile,
} from "@chum/data";
import type { PublicScenarioSummary, PublicTokenSummary } from "@chum/protocol";

export interface ScenarioEntry {
  scenario: ParsedReplayScenario;
  summary: PublicScenarioSummary;
  token: PublicTokenSummary;
}

export interface PlaybackOptions {
  tickMs?: number;
  speed?: number;
}

function isoDate(value: string): string {
  // The loader already proved this parses; this only normalises the format.
  return new Date(Date.parse(value)).toISOString();
}

/**
 * The disclosure a room must show. Replay is a historical single-token
 * scenario, not an admission through the Live safety filter, and its liquidity
 * figure is a snapshot — both facts belong on screen, not in a footnote.
 */
function buildDisclosure(file: ReplayScenarioFile): string {
  const window = `${new Date(file.window.startTs * 1000).toISOString()} to ${new Date(file.window.endTs * 1000).toISOString()}`;
  const liquidity =
    file.liquidity.usd === null
      ? "No pool reserve snapshot is available for this scenario, so no fill can be priced and positions are marked to zero."
      : `Pool liquidity is a ${isoDate(file.liquidity.fetchedAt)} reserve snapshot of $${file.liquidity.usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}, held constant for the whole window. It is not the liquidity during the replay.`;

  return [
    `Historical replay of real Coingecko minute candles for ${file.base.symbol} (${window}).`,
    `${file.stats.candleCount} candles were fetched on ${isoDate(file.fetchedAt)}; prices are never generated or interpolated.`,
    liquidity,
    "This is a single-token historical scenario, not a basket admission: the Live mint/freeze authority and holder-concentration filter is not applied to a past window, and this room does not claim the token passes it.",
    file.attribution,
  ].join(" ");
}

function buildSummary(entry: ParsedReplayScenario): PublicScenarioSummary {
  const { file } = entry;
  return {
    id: file.id,
    label: file.label,
    kind: file.kind,
    symbol: file.base.symbol,
    mint: file.base.address,
    poolAddress: file.poolAddress,
    context: file.context,
    window: { start: isoDate(file.window.start), end: isoDate(file.window.end) },
    candleCount: file.stats.candleCount,
    changePct: file.stats.changePct,
    maxDrawdownPct: file.stats.maxDrawdownPct,
    maxRunupPct: file.stats.maxRunupPct,
    fetchedAt: isoDate(file.fetchedAt),
    source: "coingecko",
    attribution: file.attribution,
    disclosure: buildDisclosure(file),
  };
}

function buildToken(file: ReplayScenarioFile): PublicTokenSummary {
  return {
    mint: file.base.address,
    symbol: file.base.symbol,
    name: file.base.name,
    poolAddress: file.poolAddress,
    liquidityUsd: file.liquidity.usd ?? 0,
    liquidityFetchedAt: isoDate(file.liquidity.fetchedAt),
    liquidityIsSnapshot: true,
    liquidityNote: file.liquidity.note,
  };
}

export class ScenarioCatalog {
  readonly #entries: Map<string, ScenarioEntry>;

  private constructor(entries: ScenarioEntry[]) {
    this.#entries = new Map(entries.map((entry) => [entry.summary.id, entry]));
  }

  /** Loads and validates every scenario file in `dir`. Throws on a bad file. */
  static load(dir: string = REPLAY_DIR): ScenarioCatalog {
    const scenarios = listReplayScenarios(dir);
    if (scenarios.length === 0) {
      throw new Error(`No replay scenarios found in ${dir}`);
    }
    return new ScenarioCatalog(
      scenarios.map((scenario) => ({
        scenario,
        summary: buildSummary(scenario),
        token: buildToken(scenario.file),
      })),
    );
  }

  get size(): number {
    return this.#entries.size;
  }

  ids(): string[] {
    return [...this.#entries.keys()];
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }

  get(id: string): ScenarioEntry {
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      throw new Error(`Unknown replay scenario "${id}". Known: ${this.ids().join(", ")}`);
    }
    return entry;
  }

  /** Public descriptors for the lobby. */
  list(): PublicScenarioSummary[] {
    return [...this.#entries.values()].map((entry) => entry.summary);
  }

  /** The default scenario: the crash, because that is the teaching case. */
  defaultId(): string {
    const crash = [...this.#entries.values()].find((entry) => entry.summary.kind === "crash");
    const first = [...this.#entries.keys()][0];
    return crash?.summary.id ?? first ?? "";
  }

  /**
   * A fresh playback per room. The candles are shared and immutable; only the
   * tick cursor is new, so two rooms on the same scenario cannot interfere.
   */
  createPlayback(id: string, options: PlaybackOptions = {}): { entry: ScenarioEntry; playback: ReplayPlayback } {
    const entry = this.get(id);
    const playback = new ReplayPlayback(entry.scenario.series, {
      ...(options.tickMs === undefined ? {} : { tickMs: options.tickMs }),
      ...(options.speed === undefined ? {} : { speed: options.speed }),
    });
    return { entry, playback };
  }
}
