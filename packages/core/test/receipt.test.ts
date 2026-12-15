import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MEMO_TEXT_MAX_BYTES,
  buildMemoText,
  canonicalStandingsPayload,
  type FinalStandingRow,
  type StandingsReceiptInput,
} from "../src/receipt.js";

function row(overrides: Partial<FinalStandingRow> = {}): FinalStandingRow {
  return {
    playerId: "p1",
    displayName: "Ada",
    finalRank: 1,
    alive: true,
    eliminatedRound: null,
    equityUsd: 10_500.25,
    pnlUsd: 500.25,
    cashUsd: 1_000,
    ...overrides,
  };
}

function input(overrides: Partial<StandingsReceiptInput> = {}): StandingsReceiptInput {
  return {
    roomId: "AB12CD",
    scenarioId: "ponke-crash-2026-12-11",
    round: 38,
    totalRounds: 38,
    standings: [row()],
    ...overrides,
  };
}

test("canonical payload is stable when rows arrive in a different order", () => {
  const first = canonicalStandingsPayload(
    input({
      standings: [
        row({ playerId: "p2", finalRank: 2, alive: false, eliminatedRound: 25, equityUsd: 8_000 }),
        row({ playerId: "p1", finalRank: 1 }),
        row({ playerId: "p3", finalRank: 3, alive: false, eliminatedRound: 13, equityUsd: 6_000 }),
      ],
    }),
  );
  const second = canonicalStandingsPayload(
    input({
      standings: [
        row({ playerId: "p3", finalRank: 3, alive: false, eliminatedRound: 13, equityUsd: 6_000 }),
        row({ playerId: "p1", finalRank: 1 }),
        row({ playerId: "p2", finalRank: 2, alive: false, eliminatedRound: 25, equityUsd: 8_000 }),
      ],
    }),
  );
  assert.equal(first, second);

  const parsed = JSON.parse(first) as {
    standings: Array<{ rank: number; equityUsd: string }>;
  };
  assert.deepEqual(
    parsed.standings.map((entry) => entry.rank),
    [1, 2, 3],
  );
  assert.equal(parsed.standings[0]?.equityUsd, "10500.250000");
});

test("canonical payload changes when a final number changes", () => {
  const base = canonicalStandingsPayload(input());
  const changed = canonicalStandingsPayload(
    input({ standings: [row({ equityUsd: 10_500.26 })] }),
  );
  assert.notEqual(base, changed);
});

test("canonical payload leaves display names out of the hash input", () => {
  const first = canonicalStandingsPayload(input({ standings: [row({ displayName: "Ada" })] }));
  const second = canonicalStandingsPayload(input({ standings: [row({ displayName: "Someone else" })] }));
  assert.equal(first, second);
});

test("canonical payload rejects non-finite money and bad room metadata", () => {
  assert.throws(() => canonicalStandingsPayload(input({ standings: [row({ equityUsd: Number.NaN })] })), /finite/);
  assert.throws(() => canonicalStandingsPayload(input({ roomId: "  " })), /roomId/);
  assert.throws(() => canonicalStandingsPayload(input({ totalRounds: 0 })), /totalRounds/);
});

test("memo text names the room and hash and fits the Memo program limit", () => {
  const hash = "a".repeat(64);
  const memo = buildMemoText({
    roomId: "AB12CD",
    standingsHash: hash,
    round: 38,
    totalRounds: 38,
    playerCount: 6,
  });
  assert.match(memo, /^chum\/v1 room=AB12CD standings=sha256:a{64} round=38\/38 players=6$/);
  assert.ok(new TextEncoder().encode(memo).length < MEMO_TEXT_MAX_BYTES);
});

test("memo text refuses a hash that is not a sha256 hex digest", () => {
  assert.throws(
    () =>
      buildMemoText({
        roomId: "AB12CD",
        standingsHash: "not-a-hash",
        round: 1,
        totalRounds: 1,
        playerCount: 1,
      }),
    /sha256/,
  );
});
