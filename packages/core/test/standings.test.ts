import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFill,
  createPortfolio,
  markPortfolio,
  type PortfolioMark,
  type TokenMark,
} from "../src/portfolio.js";
import {
  DEFAULT_MAX_WINNERS,
  determineWinners,
  rankStandings,
  resolveCut,
  revealEliminated,
  type Standing,
} from "../src/standings.js";

const TS = "2026-12-13T00:00:00.000Z";

function mark(
  overrides: Partial<PortfolioMark> & { playerId: string },
  startingBankrollUsd = 10_000,
): PortfolioMark {
  const equityUsd = overrides.equityUsd ?? startingBankrollUsd;
  const pnlUsd = overrides.pnlUsd ?? equityUsd - startingBankrollUsd;
  return {
    joinIndex: 0,
    cashUsd: equityUsd,
    positionsMidValueUsd: 0,
    positionsExitValueUsd: 0,
    startingBankrollUsd,
    liquidationSlippageUsd: 0,
    liquidationFeeUsd: 0,
    liquidationCostUsd: 0,
    unpricedMints: [],
    positions: [],
    ...overrides,
    equityUsd,
    pnlUsd,
    pnlPct: overrides.pnlPct ?? (pnlUsd / startingBankrollUsd) * 100,
  };
}

function tokenMark(overrides: Partial<TokenMark> = {}): TokenMark {
  return { mint: "A", midPrice: 1, liquidityUsd: 100_000, source: "coingecko", timestamp: TS, ...overrides };
}

function approx(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

test("players are ranked best PnL first", () => {
  const standings = rankStandings([
    mark({ playerId: "alice", joinIndex: 0, equityUsd: 9_000 }),
    mark({ playerId: "bob", joinIndex: 1, equityUsd: 11_000 }),
    mark({ playerId: "carol", joinIndex: 2, equityUsd: 10_000 }),
  ]);

  assert.deepEqual(
    standings.map((s) => s.playerId),
    ["bob", "carol", "alice"],
  );
  assert.deepEqual(
    standings.map((s) => s.rank),
    [1, 2, 3],
  );
  assert.deepEqual(
    standings.map((s) => s.sharedRank),
    [1, 2, 3],
  );
  assert.ok(standings.every((s) => !s.tied));
  assert.equal(standings[0]?.pnlUsd, 1_000);
  assert.equal(standings[0]?.pnlPct, 10);
  assert.equal(standings[2]?.pnlUsd, -1_000);
  assert.equal(standings[2]?.pnlPct, -10);
});

test("ranking uses exit value, not mid value", () => {
  const deepBuy = applyFill(createPortfolio({ playerId: "deep", joinIndex: 0, startingBankrollUsd: 10_000 }), {
    mint: "A",
    side: "buy",
    sizeUsd: 4_800,
    mark: tokenMark({ liquidityUsd: 10_000_000 }),
    timestamp: TS,
  });
  const thinBuy = applyFill(createPortfolio({ playerId: "thin", joinIndex: 1, startingBankrollUsd: 10_000 }), {
    mint: "A",
    side: "buy",
    sizeUsd: 5_000,
    mark: tokenMark(),
    timestamp: TS,
  });
  assert.equal(deepBuy.ok && thinBuy.ok, true);
  if (!deepBuy.ok || !thinBuy.ok) return;

  const deep = markPortfolio(deepBuy.portfolio, [tokenMark({ liquidityUsd: 10_000_000 })]);
  const thin = markPortfolio(thinBuy.portfolio, [tokenMark()]);
  assert.ok(thin.positionsMidValueUsd > deep.positionsMidValueUsd);

  const standings = rankStandings([thin, deep]);
  assert.equal(standings[0]?.playerId, "deep");
  assert.equal(standings[1]?.playerId, "thin");
  assert.ok((standings[1]?.pnlUsd ?? 0) < (standings[0]?.pnlUsd ?? 0));
});

test("players on identical PnL share a rank and are ordered by join index", () => {
  const standings = rankStandings([
    mark({ playerId: "late", joinIndex: 3, equityUsd: 10_500 }),
    mark({ playerId: "early", joinIndex: 1, equityUsd: 10_500 }),
    mark({ playerId: "behind", joinIndex: 2, equityUsd: 9_500 }),
  ]);

  assert.deepEqual(
    standings.map((s) => s.playerId),
    ["early", "late", "behind"],
  );
  assert.deepEqual(
    standings.map((s) => s.sharedRank),
    [1, 1, 3],
  );
  assert.deepEqual(
    standings.map((s) => s.rank),
    [1, 2, 3],
  );
  assert.deepEqual(
    standings.map((s) => s.tied),
    [true, true, false],
  );
});

test("players tied even on join index are ordered by player id, reproducibly", () => {
  const input = [
    mark({ playerId: "zed", joinIndex: 0, equityUsd: 10_000 }),
    mark({ playerId: "amy", joinIndex: 0, equityUsd: 10_000 }),
    mark({ playerId: "moz", joinIndex: 0, equityUsd: 10_000 }),
  ];

  const first = rankStandings(input);
  const second = rankStandings(input);
  assert.deepEqual(
    first.map((s) => s.playerId),
    ["amy", "moz", "zed"],
  );
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((s) => s.sharedRank),
    [1, 1, 1],
  );
});

test("rankings are stable and do not mutate the input", () => {
  const input = [
    mark({ playerId: "a", joinIndex: 0, equityUsd: 9_000 }),
    mark({ playerId: "b", joinIndex: 1, equityUsd: 11_000 }),
  ];
  const snapshot = structuredClone(input);
  rankStandings(input);
  assert.deepEqual(input, snapshot);
});

test("a broken mark throws instead of silently deciding who is eliminated", () => {
  assert.throws(() => rankStandings([mark({ playerId: "a", equityUsd: 1, pnlUsd: Number.NaN })]), TypeError);
  assert.throws(
    () => rankStandings([mark({ playerId: "a", equityUsd: Number.POSITIVE_INFINITY })]),
    TypeError,
  );
});

test("a cut eliminates the lowest N and keeps the rest in order", () => {
  const standings = rankStandings(
    ["first", "second", "third", "fourth", "fifth", "sixth"].map((playerId, index) =>
      mark({ playerId, joinIndex: index, equityUsd: 10_000 - index * 100 }),
    ),
  );

  const cut = resolveCut({ standings, cutCount: 2 });
  assert.equal(cut.requestedCutCount, 2);
  assert.equal(cut.cutCount, 2);
  assert.deepEqual(
    cut.survivors.map((s) => s.playerId),
    ["first", "second", "third", "fourth"],
  );
  // Worst first: the first name read out is the deepest loser.
  assert.deepEqual(
    cut.eliminated.map((s) => s.playerId),
    ["sixth", "fifth"],
  );
  assert.equal(cut.gameOver, false);
  assert.deepEqual(cut.winners, []);
});

test("a tie at the cut boundary is broken deterministically by join order", () => {
  const standings = rankStandings([
    mark({ playerId: "early", joinIndex: 0, equityUsd: 10_000 }),
    mark({ playerId: "late", joinIndex: 1, equityUsd: 10_000 }),
  ]);

  const cut = resolveCut({ standings, cutCount: 1 });
  assert.deepEqual(cut.eliminated.map((s) => s.playerId), ["late"]);
  assert.deepEqual(cut.survivors.map((s) => s.playerId), ["early"]);
  assert.equal(cut.survivors[0]?.tied, true, "the survivor is still shown as tied");
});

test("a cut never removes the last player", () => {
  const standings = rankStandings(
    ["a", "b", "c", "d"].map((playerId, index) =>
      mark({ playerId, joinIndex: index, equityUsd: 10_000 - index * 100 }),
    ),
  );

  const cut = resolveCut({ standings, cutCount: 5 });
  assert.equal(cut.requestedCutCount, 5);
  assert.equal(cut.cutCount, 3);
  assert.deepEqual(cut.survivors.map((s) => s.playerId), ["a"]);
  assert.deepEqual(cut.eliminated.map((s) => s.playerId), ["d", "c", "b"]);
  assert.equal(cut.gameOver, true);
  assert.deepEqual(cut.winners.map((s) => s.playerId), ["a"]);
});

test("survivors can be kept above a configured floor", () => {
  const standings = rankStandings(
    ["a", "b", "c", "d", "e"].map((playerId, index) =>
      mark({ playerId, joinIndex: index, equityUsd: 10_000 - index * 100 }),
    ),
  );

  const cut = resolveCut({ standings, cutCount: 4, minSurvivors: 3, maxWinners: 3 });
  assert.equal(cut.cutCount, 2);
  assert.equal(cut.survivors.length, 3);
  assert.equal(cut.gameOver, true);
  assert.equal(cut.winners.length, 3);
});

test("a cut of zero changes nothing and the game continues while more than three are alive", () => {
  const standings = rankStandings(
    ["a", "b", "c", "d"].map((playerId, index) =>
      mark({ playerId, joinIndex: index, equityUsd: 10_000 - index * 100 }),
    ),
  );

  const cut = resolveCut({ standings, cutCount: 0 });
  assert.equal(cut.cutCount, 0);
  assert.deepEqual(cut.survivors.map((s) => s.playerId), ["a", "b", "c", "d"]);
  assert.deepEqual(cut.eliminated, []);
  assert.equal(cut.gameOver, false);
  assert.deepEqual(cut.winners, []);
});

test("the game ends with one to three players left, all of them winners", () => {
  for (const alive of [1, 2, 3]) {
    const standings = rankStandings(
      Array.from({ length: alive }, (_, index) =>
        mark({ playerId: `p${index}`, joinIndex: index, equityUsd: 10_000 - index * 100 }),
      ),
    );
    const result = determineWinners(standings);
    assert.equal(result.gameOver, true, `${alive} players should end the game`);
    assert.equal(result.winners.length, alive);
    assert.deepEqual(
      result.winners.map((s) => s.rank),
      Array.from({ length: alive }, (_, index) => index + 1),
    );
  }

  const four = rankStandings(
    Array.from({ length: 4 }, (_, index) => mark({ playerId: `p${index}`, joinIndex: index })),
  );
  const stillPlaying = determineWinners(four);
  assert.equal(stillPlaying.gameOver, false);
  assert.deepEqual(stillPlaying.winners, []);
  assert.equal(DEFAULT_MAX_WINNERS, 3);
});

test("a player can win by being the only survivor of a cut", () => {
  const standings = rankStandings([
    mark({ playerId: "winner", joinIndex: 0, equityUsd: 12_000 }),
    mark({ playerId: "runner-up", joinIndex: 1, equityUsd: 8_000 }),
  ]);
  const cut = resolveCut({ standings, cutCount: 1 });
  assert.equal(cut.gameOver, true);
  assert.deepEqual(cut.winners.map((s) => s.playerId), ["winner"]);
  assert.deepEqual(cut.eliminated.map((s) => s.playerId), ["runner-up"]);
});

test("an empty room is over and has no winner", () => {
  const cut = resolveCut({ standings: [], cutCount: 2 });
  assert.equal(cut.cutCount, 0);
  assert.deepEqual(cut.survivors, []);
  assert.deepEqual(cut.eliminated, []);
  assert.equal(cut.gameOver, true);
  assert.deepEqual(cut.winners, []);

  assert.deepEqual(determineWinners([]), { gameOver: true, winners: [] });
});

test("invalid cut inputs are rejected", () => {
  const standings = rankStandings([mark({ playerId: "a", joinIndex: 0 })]);
  assert.throws(() => resolveCut({ standings, cutCount: -1 }), RangeError);
  assert.throws(() => resolveCut({ standings, cutCount: 1.5 }), RangeError);
  assert.throws(() => resolveCut({ standings, cutCount: 1, minSurvivors: 0 }), RangeError);
  assert.throws(() => resolveCut({ standings, cutCount: 1, maxWinners: 0 }), RangeError);
});

test("the reveal shows eliminated positions, worst first, and never the survivors'", () => {
  const bought = applyFill(createPortfolio({ playerId: "gone", joinIndex: 0, startingBankrollUsd: 10_000 }), {
    mint: "A",
    side: "buy",
    sizeUsd: 1_000,
    mark: tokenMark(),
    timestamp: TS,
  });
  assert.equal(bought.ok, true);
  if (!bought.ok) return;

  const goneMark = markPortfolio(bought.portfolio, [tokenMark()]);
  const survivorMark = markPortfolio(createPortfolio({ playerId: "alive", joinIndex: 1, startingBankrollUsd: 10_000 }), []);

  const standings = rankStandings([goneMark, survivorMark]);
  const cut = resolveCut({ standings, cutCount: 1 });
  assert.deepEqual(cut.eliminated.map((s) => s.playerId), ["gone"]);

  const reveal = revealEliminated({
    eliminated: cut.eliminated,
    marks: [goneMark, survivorMark],
    round: 3,
  });

  assert.equal(reveal.round, 3);
  assert.equal(reveal.players.length, 1);
  const player = reveal.players[0];
  assert.ok(player);
  assert.equal(player.playerId, "gone");
  assert.equal(player.exitOrder, 1);
  assert.equal(player.rank, 2);
  assert.equal(player.positions.length, 1);
  approx(player.positions[0]?.exitValueUsd ?? 0, 977.4509803921568);
  approx(player.positions[0]?.units ?? 0, 1_000);
  approx(player.liquidationCostUsd, 22.549019607842167);
  approx(player.equityUsd, 9_954.390980392158);
  approx(player.pnlUsd, -45.60901960784213);
  assert.ok(!reveal.players.some((p) => p.playerId === "alive"));
});

test("the reveal keeps the cut order and flags positions that could not be priced", () => {
  const bought = applyFill(createPortfolio({ playerId: "stuck", joinIndex: 0, startingBankrollUsd: 10_000 }), {
    mint: "A",
    side: "buy",
    sizeUsd: 1_000,
    mark: tokenMark(),
    timestamp: TS,
  });
  assert.equal(bought.ok, true);
  if (!bought.ok) return;

  const stuck = markPortfolio(bought.portfolio, []);
  const flat1 = mark({ playerId: "flat-1", joinIndex: 1, equityUsd: 10_000, cashUsd: 10_000 });
  const flat2 = mark({ playerId: "flat-2", joinIndex: 2, equityUsd: 10_001, cashUsd: 10_001 });

  const standings = rankStandings([flat2, stuck, flat1]);
  assert.deepEqual(
    standings.map((s) => s.playerId),
    ["flat-2", "flat-1", "stuck"],
  );

  const cut = resolveCut({ standings, cutCount: 2 });
  const reveal = revealEliminated({
    eliminated: cut.eliminated,
    marks: [flat1, flat2, stuck],
    round: 1,
  });

  assert.deepEqual(
    reveal.players.map((p) => [p.exitOrder, p.playerId]),
    [
      [1, "stuck"],
      [2, "flat-1"],
    ],
  );
  const revealed = reveal.players[0];
  assert.ok(revealed);
  assert.deepEqual(revealed.unpricedMints, ["A"]);
  assert.equal(revealed.positions[0]?.priceable, false);
  assert.equal(revealed.positions[0]?.exitValueUsd, 0);
  assert.deepEqual(reveal.players[1]?.positions, []);
});

test("a reveal without a portfolio mark is a data error, not an empty reveal", () => {
  const standings = rankStandings([mark({ playerId: "ghost", joinIndex: 0 })]);
  assert.throws(
    () => revealEliminated({ eliminated: standings, marks: [], round: 1 }),
    /No portfolio mark for eliminated player ghost/,
  );
});

test("a full round: trade, mark, rank, cut, reveal, crown the winners", () => {
  const marks = [tokenMark()];
  const players: { id: string; buy: number; joinIndex: number }[] = [
    { id: "risky", buy: 4_900, joinIndex: 0 },
    { id: "heavy", buy: 3_000, joinIndex: 1 },
    { id: "steady", buy: 1_000, joinIndex: 2 },
    { id: "light", buy: 200, joinIndex: 3 },
    { id: "idle", buy: 0, joinIndex: 4 },
  ];

  const portfolios = new Map(
    players.map(({ id, buy, joinIndex }) => {
      const start = createPortfolio({ playerId: id, joinIndex, startingBankrollUsd: 10_000 });
      if (buy === 0) return [id, start] as const;
      const filled = applyFill(start, { mint: "A", side: "buy", sizeUsd: buy, mark: tokenMark(), timestamp: TS });
      if (!filled.ok) throw new Error(filled.rejection.message);
      return [id, filled.portfolio] as const;
    }),
  );

  const marked = players.map(({ id }) => {
    const portfolio = portfolios.get(id);
    assert.ok(portfolio);
    return markPortfolio(portfolio, marks);
  });
  const standings: Standing[] = rankStandings(marked);

  // Doing nothing beats paying the spread; the biggest position in a thin pool
  // is the worst of the five.
  assert.deepEqual(
    standings.map((s) => s.playerId),
    ["idle", "light", "steady", "heavy", "risky"],
  );

  // Cut two: five players down to three, which ends the game (spec 6.3).
  const cut = resolveCut({ standings, cutCount: 2 });
  assert.equal(cut.cutCount, 2);
  assert.equal(cut.gameOver, true);
  assert.deepEqual(cut.eliminated.map((s) => s.playerId), ["risky", "heavy"]);
  assert.deepEqual(cut.winners.map((s) => s.playerId), ["idle", "light", "steady"]);

  const reveal = revealEliminated({ eliminated: cut.eliminated, marks: marked, round: 1 });
  assert.deepEqual(
    reveal.players.map((p) => p.playerId),
    ["risky", "heavy"],
  );
  const risky = reveal.players[0];
  assert.ok(risky);
  assert.equal(risky.positions.length, 1);
  assert.equal(risky.positions[0]?.mint, "A");
  assert.equal(risky.cashUsd, portfolios.get("risky")?.cashUsd);
  approx(
    risky.equityUsd,
    (portfolios.get("risky")?.cashUsd ?? 0) +
      (risky.positions[0]?.exitValueUsd ?? 0),
  );

  // One more cut from the survivors leaves a sole winner.
  const finalCut = resolveCut({ standings: cut.survivors, cutCount: 2 });
  assert.equal(finalCut.gameOver, true);
  assert.deepEqual(finalCut.winners.map((s) => s.playerId), ["idle"]);
});
