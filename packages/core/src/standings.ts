import type { PortfolioMark, PositionMark } from "./portfolio.js";

/**
 * Standings, cuts and winners — spec 6.3.
 *
 * At each cut every portfolio is marked to its exit value (see
 * `markPortfolio`), ranked by PnL, and the lowest N are eliminated. The
 * eliminated players' positions are then revealed; survivors stay hidden until
 * the next cut. The last one to three players standing win.
 *
 * Ranking is on exit value, never on mid value, which is the whole point of the
 * game: a player holding a large nominal position in a thin pool can be ranked
 * below a player with a smaller position in a deep one.
 *
 * Ties are resolved by a fixed, documented rule so a cut is always
 * reproducible: PnL, then equity, then join order, then player id. Tied players
 * still share a `sharedRank`, so the UI can say "tied for 2nd, cut by join
 * order" rather than inventing a winner.
 */

/** The last one to three players standing are winners. */
export const DEFAULT_MAX_WINNERS = 3;

/** Never cut below this many players, whatever the cut count asks for. */
export const DEFAULT_MIN_SURVIVORS = 1;

export interface Standing {
  playerId: string;
  joinIndex: number;
  /** 1-based position after tie-breaks. This is the order a cut uses. */
  rank: number;
  /** Competition rank: players on identical PnL and equity share it (1, 1, 3 …). */
  sharedRank: number;
  /** True when another player shares this PnL and equity. */
  tied: boolean;
  equityUsd: number;
  pnlUsd: number;
  pnlPct: number;
}

export interface WinnerOptions {
  /** Maximum number of players who can win. Default 3 (spec 6.3). */
  maxWinners?: number;
}

export interface WinnerResult {
  gameOver: boolean;
  /** Empty while the game continues. */
  winners: Standing[];
}

export interface CutInput {
  /** Players still alive. Eliminated players must not be passed in again. */
  standings: readonly Standing[];
  /** How many of the lowest-ranked players this cut should remove. */
  cutCount: number;
  /** Floor on the number of survivors. Default 1: a game always has a winner. */
  minSurvivors?: number;
  /** Maximum number of winners. Default 3. */
  maxWinners?: number;
}

export interface CutOutcome {
  /** What was asked for, before the survivor floor was applied. */
  requestedCutCount: number;
  /** What actually happened. */
  cutCount: number;
  /** Still alive, best rank first. */
  survivors: Standing[];
  /** Eliminated this cut, worst rank first: index 0 is the first name read out. */
  eliminated: Standing[];
  /** Populated only when the game is over. */
  winners: Standing[];
  gameOver: boolean;
}

export interface RevealedPlayer {
  playerId: string;
  rank: number;
  sharedRank: number;
  /** 1 = first player eliminated by this cut. */
  exitOrder: number;
  equityUsd: number;
  pnlUsd: number;
  pnlPct: number;
  cashUsd: number;
  startingBankrollUsd: number;
  /** The positions that were hidden until this cut. */
  positions: PositionMark[];
  /** Slippage plus fees the player would have paid to get out. */
  liquidationCostUsd: number;
  /** Mints that could not be priced and were marked to zero. */
  unpricedMints: string[];
}

export interface RevealInput {
  /** The `eliminated` array from a `CutOutcome`, worst rank first. */
  eliminated: readonly Standing[];
  /** Portfolio marks for the same round. Survivors are ignored. */
  marks: readonly PortfolioMark[];
  /** The round that just ended. */
  round: number;
}

export interface Reveal {
  round: number;
  players: RevealedPlayer[];
}

function compareStandings(a: Standing, b: Standing): number {
  if (a.pnlUsd !== b.pnlUsd) return b.pnlUsd - a.pnlUsd;
  if (a.equityUsd !== b.equityUsd) return b.equityUsd - a.equityUsd;
  if (a.joinIndex !== b.joinIndex) return a.joinIndex - b.joinIndex;
  return a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;
}

/**
 * Ranks marked portfolios best first.
 *
 * Throws on a non-finite PnL: a broken mark must not silently decide who is
 * eliminated. Callers pass `markPortfolio` output, which cannot produce one.
 */
export function rankStandings(marks: readonly PortfolioMark[]): Standing[] {
  const rows: Standing[] = marks.map((mark) => {
    if (!Number.isFinite(mark.pnlUsd) || !Number.isFinite(mark.equityUsd)) {
      throw new TypeError(`Portfolio mark for ${mark.playerId} has a non-finite PnL or equity`);
    }
    return {
      playerId: mark.playerId,
      joinIndex: mark.joinIndex,
      rank: 0,
      sharedRank: 0,
      tied: false,
      equityUsd: mark.equityUsd,
      pnlUsd: mark.pnlUsd,
      pnlPct: mark.pnlPct,
    };
  });

  rows.sort(compareStandings);

  const tieCounts = new Map<string, number>();
  rows.forEach((row, index) => {
    const previous = index === 0 ? undefined : rows[index - 1];
    const tieKey = `${row.pnlUsd}:${row.equityUsd}`;
    if (previous && previous.pnlUsd === row.pnlUsd && previous.equityUsd === row.equityUsd) {
      row.sharedRank = previous.sharedRank;
    } else {
      row.sharedRank = index + 1;
    }
    row.rank = index + 1;
    tieCounts.set(tieKey, (tieCounts.get(tieKey) ?? 0) + 1);
  });

  for (const row of rows) {
    row.tied = (tieCounts.get(`${row.pnlUsd}:${row.equityUsd}`) ?? 0) > 1;
  }

  return rows;
}

/**
 * Works out whether the game is over and who won.
 *
 * The game ends when at most `maxWinners` players are left; every survivor is a
 * winner, best rank first. With no players at all the room is over and has no
 * winner: an empty room is a data problem, not a victory.
 */
export function determineWinners(
  standings: readonly Standing[],
  options: WinnerOptions = {},
): WinnerResult {
  const maxWinners = options.maxWinners ?? DEFAULT_MAX_WINNERS;
  assertIntegerAtLeast(maxWinners, 1, "maxWinners");

  if (standings.length === 0) return { gameOver: true, winners: [] };

  const ordered = [...standings].sort(compareStandings);
  const gameOver = ordered.length <= maxWinners;
  return { gameOver, winners: gameOver ? ordered.slice(0, maxWinners) : [] };
}

/**
 * Applies one cut: eliminate the lowest `cutCount` players, never dropping the
 * field below `minSurvivors`, and report the winners if that ends the game.
 *
 * `cutCount` is clamped rather than rejected. A schedule that asks for five
 * eliminations from four players is a configuration that has run past the end of
 * the game, not a programming error; the cut removes what it can and the room
 * finishes.
 */
export function resolveCut(input: CutInput): CutOutcome {
  const requestedCutCount = input.cutCount;
  assertIntegerAtLeast(requestedCutCount, 0, "cutCount");
  const minSurvivors = input.minSurvivors ?? DEFAULT_MIN_SURVIVORS;
  assertIntegerAtLeast(minSurvivors, 1, "minSurvivors");

  const ordered = [...input.standings].sort(compareStandings);
  const maxCut = Math.max(0, ordered.length - minSurvivors);
  const cutCount = Math.min(requestedCutCount, maxCut);

  const survivors = ordered.slice(0, ordered.length - cutCount);
  const eliminated = ordered.slice(ordered.length - cutCount).reverse();
  const { gameOver, winners } = determineWinners(survivors, { maxWinners: input.maxWinners });

  return { requestedCutCount, cutCount, survivors, eliminated, winners, gameOver };
}

/**
 * Builds the reveal for a cut: what each eliminated player was holding, marked
 * to exit value, with the cost of getting out.
 *
 * Survivors' positions are deliberately not returned here: they stay hidden
 * until their own cut.
 */
export function revealEliminated(input: RevealInput): Reveal {
  assertIntegerAtLeast(input.round, 0, "round");

  const marksByPlayer = new Map(input.marks.map((mark) => [mark.playerId, mark]));

  const players = input.eliminated.map((standing, index) => {
    const mark = marksByPlayer.get(standing.playerId);
    if (!mark) {
      throw new TypeError(`No portfolio mark for eliminated player ${standing.playerId}`);
    }
    return {
      playerId: standing.playerId,
      rank: standing.rank,
      sharedRank: standing.sharedRank,
      exitOrder: index + 1,
      equityUsd: standing.equityUsd,
      pnlUsd: standing.pnlUsd,
      pnlPct: standing.pnlPct,
      cashUsd: mark.cashUsd,
      startingBankrollUsd: mark.startingBankrollUsd,
      positions: mark.positions.map((position) => ({ ...position })),
      liquidationCostUsd: mark.liquidationCostUsd,
      unpricedMints: [...mark.unpricedMints],
    };
  });

  return { round: input.round, players };
}

function assertIntegerAtLeast(value: number, minimum: number, name: string): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer >= ${minimum}: ${value}`);
  }
}
