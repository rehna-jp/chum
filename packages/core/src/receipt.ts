/**
 * Canonical final-standings payload for the devnet Memo receipt (spec 6.7).
 *
 * The memo transaction carries the room id and a hash of the final standings,
 * so anyone holding the same payload can recompute the hash and check it. That
 * only works if the bytes being hashed are fixed:
 *
 * - rows are sorted by final rank, then player id;
 * - money is written as fixed six-decimal strings, never as a raw float;
 * - display names are deliberately excluded. They are cosmetic, mutable and
 *   would put player-chosen text on a public ledger for no verification gain.
 *
 * The actual sha256 (and the transaction) happen server-side; this module stays
 * pure so the canonical form can be unit tested without a network or a clock.
 */

/** One player's final result, as written into the receipt payload. */
export interface FinalStandingRow {
  playerId: string;
  /** Kept for the UI / logs, but never hashed. */
  displayName: string;
  /** 1-based final placement: survivors first, then latest eliminated. */
  finalRank: number;
  alive: boolean;
  /** Round the player was cut or forfeited, or null for a survivor. */
  eliminatedRound: number | null;
  equityUsd: number;
  pnlUsd: number;
  cashUsd: number;
}

export interface StandingsReceiptInput {
  roomId: string;
  scenarioId: string;
  round: number;
  totalRounds: number;
  standings: readonly FinalStandingRow[];
}

/** Solana Memo program rejects transactions whose memo bytes exceed this. */
export const MEMO_TEXT_MAX_BYTES = 566;

const AMOUNT_DECIMALS = 6;

function fixedAmount(value: number, field: string): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${field} must be a finite number to enter the standings receipt`);
  }
  return value.toFixed(AMOUNT_DECIMALS);
}

/**
 * Stable JSON for hashing. Two runs over the same final standings produce the
 * same bytes even if the rows were collected in a different order.
 */
export function canonicalStandingsPayload(input: StandingsReceiptInput): string {
  if (input.roomId.trim().length === 0) throw new RangeError("roomId must not be empty");
  if (input.scenarioId.trim().length === 0) throw new RangeError("scenarioId must not be empty");
  if (!Number.isInteger(input.round) || input.round < 0) {
    throw new RangeError("round must be a non-negative integer");
  }
  if (!Number.isInteger(input.totalRounds) || input.totalRounds < 1) {
    throw new RangeError("totalRounds must be a positive integer");
  }

  const rows = [...input.standings].sort((a, b) => {
    if (a.finalRank !== b.finalRank) return a.finalRank - b.finalRank;
    return a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;
  });

  return JSON.stringify({
    version: 1,
    roomId: input.roomId,
    scenarioId: input.scenarioId,
    round: input.round,
    totalRounds: input.totalRounds,
    playerCount: rows.length,
    standings: rows.map((row) => ({
      rank: row.finalRank,
      playerId: row.playerId,
      alive: row.alive,
      eliminatedRound: row.eliminatedRound,
      equityUsd: fixedAmount(row.equityUsd, "equityUsd"),
      pnlUsd: fixedAmount(row.pnlUsd, "pnlUsd"),
      cashUsd: fixedAmount(row.cashUsd, "cashUsd"),
    })),
  });
}

/**
 * The memo text itself. Room id and hash are both present, and the memo stays
 * well under the Memo program's 566-byte limit.
 */
export function buildMemoText(input: {
  roomId: string;
  standingsHash: string;
  round: number;
  totalRounds: number;
  playerCount: number;
}): string {
  if (!/^[0-9a-f]{64}$/.test(input.standingsHash)) {
    throw new RangeError("standingsHash must be a lowercase 64-character sha256 hex digest");
  }
  const memo =
    `chum/v1 room=${input.roomId} standings=sha256:${input.standingsHash} ` +
    `round=${input.round}/${input.totalRounds} players=${input.playerCount}`;
  if (new TextEncoder().encode(memo).length > MEMO_TEXT_MAX_BYTES) {
    throw new RangeError("memo text exceeds the Solana Memo program size limit");
  }
  return memo;
}
