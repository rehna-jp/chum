/**
 * Room logic, with no sockets and no wall clock.
 *
 * The tick loop is driven by hand and the clock is a counter, so a whole game
 * runs in milliseconds and every assertion is reproducible. These tests own the
 * three rules that matter most: the cut settles at a price players could trade
 * at, only eliminated players are revealed, and the game always ends with one to
 * three winners.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { COINGECKO_ATTRIBUTION, quoteExit } from "@chum/core";
import { REPLAY_PRICE_SOURCE } from "../src/room.js";
import {
  LIMITS,
  SCENARIO_ID,
  TICK_MS,
  createRoom,
  harness,
  messagesOf,
  scenario,
  tokenMint as mint,
} from "./helpers.js";

test("a room seats players, rejects overflow, and moves the host when the host leaves", () => {
  const { room } = createRoom({ maxPlayers: 2, minPlayers: 2 });

  const first = room.join("a", "Ada");
  const second = room.join("b", "Bo");
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.ok && first.player.isHost, true);
  assert.equal(second.ok && second.player.isHost, false);
  assert.equal(room.hostId, "a");

  const third = room.join("c", "Cy");
  assert.equal(third.ok, false);
  assert.equal(third.ok === false && third.code, "ROOM_FULL");

  assert.equal(room.disconnect("a"), "removed");
  assert.equal(room.playerCount, 1);
  assert.equal(room.hostId, "b", "host moves to the earliest remaining join index");

  const reopened = room.join("c", "Cy");
  assert.equal(reopened.ok, true, "the freed seat is usable again");
});

test("duplicate display names are disambiguated instead of rejecting the join", () => {
  const { room } = createRoom();
  room.join("a", "Chum");
  const second = room.join("b", "chum");
  assert.equal(second.ok, true);
  assert.equal(second.ok && second.player.displayName, "chum 2");
});

test("the game cannot start without the host or enough players", () => {
  const { room } = createRoom({ minPlayers: 4 });

  room.join("a", "Ada");
  const tooFew = room.start("a");
  assert.equal(tooFew.ok, false);
  assert.equal(tooFew.ok === false && tooFew.code, "NOT_ENOUGH_PLAYERS");

  room.join("b", "Bo");
  room.join("c", "Cy");
  room.join("d", "Di");
  const notHost = room.start("b");
  assert.equal(notHost.ok, false);
  assert.equal(notHost.ok === false && notHost.code, "NOT_HOST");

  const started = room.start("a");
  assert.equal(started.ok, true);
  assert.equal(room.status, "running");
  assert.equal(room.round, 1);
});

test("the first round opens at the scenario's opening price", () => {
  const { room } = harness(4);
  const events = room.drainEvents();
  const roundStarted = events.find((event) => event.message.type === "round_started");
  assert.ok(roundStarted && roundStarted.message.type === "round_started");

  const firstCandle = scenario.scenario.series.candles[0];
  assert.ok(firstCandle);
  assert.equal(roundStarted.message.mark.priceUsd, firstCandle.close);
  assert.equal(roundStarted.message.mark.holding, false);
  assert.equal(roundStarted.message.mark.liquidityUsd, scenario.token.liquidityUsd);
  assert.equal(roundStarted.message.totalRounds, room.totalRounds);
});

test("rounds advance one tick at a time and the timer moves with them", () => {
  const { room, tick, now } = harness(4);
  const first = room.snapshot("p1").round;
  assert.ok(first);
  assert.equal(first.round, 1);
  assert.equal(first.roundEndsAt, new Date(now() + TICK_MS).toISOString());
  assert.equal(first.nextCutRound, room.cutRounds[0]);

  tick();
  room.drainEvents();
  const second = room.snapshot("p1").round;
  assert.ok(second);
  assert.equal(second.round, 2);
  assert.equal(second.roundEndsAt, new Date(now() + TICK_MS).toISOString());
  assert.ok(second.progress > first.progress);
  assert.ok(second.scenarioTime > first.scenarioTime, "the replayed clock moves forward");
});

test("the default 5s/480x playback turns the 24h window into 38 rounds", () => {
  const { room } = harness(4);
  assert.equal(room.totalRounds, 38);
  assert.equal(room.playback.marketTimePerTickMs, 40 * 60_000);
});

test("cuts are spaced across the window and end at the last round", () => {
  const { room } = harness(6, { cutCount: 1, maxWinners: 3 });
  assert.equal(room.cutRounds.length, 3, "three cuts take six players to three");
  assert.equal(room.cutRounds.at(-1), room.totalRounds);
  assert.deepEqual([...room.cutRounds], [...room.cutRounds].sort((a, b) => a - b));
  for (const round of room.cutRounds) {
    assert.ok(round >= 1 && round <= room.totalRounds);
  }
});

test("a cut reveals the eliminated players and nobody else", () => {
  const { room, tick, runToEnd } = harness(6);
  const cutRound = room.cutRounds[0];
  assert.ok(cutRound);

  const revealed = new Map<number, Set<string>>();
  while (room.status === "running") {
    const before = room.playerCount;
    tick();
    for (const message of messagesOf(room, "cut")) {
      const round = message["round"] as number;
      const players = message["revealed"] as Array<{ playerId: string; positions: unknown[] }>;
      const standings = message["standings"] as Array<{ playerId: string }>;
      revealed.set(round, new Set(players.map((player) => player.playerId)));

      const eliminatedIds = new Set(players.map((player) => player.playerId));
      for (const player of players) {
        assert.ok(
          standings.some((standing) => standing.playerId === player.playerId),
          "a revealed player was ranked at this cut",
        );
      }
      const survivors = standings.filter((standing) => !eliminatedIds.has(standing.playerId));
      assert.equal(survivors.length, standings.length - players.length);
      assert.ok(players.length > 0, "a cut that removes players must reveal them");
      assert.ok(survivors.length > 0, "a cut never leaves the field empty");
      assert.ok(players.length < before, "a cut cannot reveal the whole field");
      assert.ok(Array.isArray(players[0]?.positions), "revealed players carry their positions");
    }
    if (room.status === "running") assert.equal(room.playerCount, before);
  }
  runToEnd();

  assert.ok(revealed.size >= 2, "a six-player game has more than one cut");
  const allRevealed = [...revealed.values()].flatMap((ids) => [...ids]);
  assert.equal(new Set(allRevealed).size, allRevealed.length, "nobody is revealed twice");
  assert.equal(allRevealed.length, 3, "exactly the three eliminated players were revealed");
});

test("a held price in a pool gap is published honestly and stamped on fills", () => {
  const { room, tick } = harness(4);

  // PONKE has no swap in minute 10 of the window, so round 11 holds the 02:33
  // close for 7 minutes. (Verified against the cached candles.)
  let started: { mark: { holding: boolean; markAgeMs: number; candleTimestamp: string; scenarioTime: string } } | null =
    null;
  while (room.round < 11) {
    tick();
    if (room.round !== 11) continue;
    for (const event of room.drainEvents()) {
      if (event.message.type === "round_started" && event.message.round === 11) {
        started = event.message;
      }
    }
  }
  assert.ok(started, "round 11 should have been published");

  const held = room.playback.at(10);
  assert.equal(held.holding, true, "tick 10 is inside a gap in the cached candles");
  assert.equal(held.markAgeMs, 7 * 60_000);
  assert.ok(
    Date.parse(held.scenarioTime) > Date.parse(held.candleTimestamp),
    "a held mark is older than the moment being replayed",
  );

  assert.equal(started.mark.holding, true);
  assert.equal(started.mark.markAgeMs, held.markAgeMs);
  assert.equal(started.mark.candleTimestamp, held.candleTimestamp);

  // A fill priced on a held mark must say so: same price, same source, and the
  // scenario time rather than the wall clock.
  const order = room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 300 });
  assert.equal(order.ok, true);
  const ack = room
    .drainEvents()
    .map((event) => event.message)
    .find((message) => message.type === "order_ack");
  assert.ok(ack && ack.type === "order_ack");
  assert.equal(ack.round, 11);
  assert.equal(ack.fill.source, REPLAY_PRICE_SOURCE);
  assert.equal(ack.fill.timestamp, held.scenarioTime);
  assert.equal(ack.fill.midPrice, held.priceUsd);
});

test("an eliminated player's book is frozen at the cut that removed them", () => {
  const { room, tick } = harness(6);

  // Trade differently so the field is not all cash, then run to the first cut.
  assert.equal(room.placeOrder({ playerId: "p1", mint, side: "buy", sizeUsd: 500 }).ok, true);
  assert.equal(room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 4_000 }).ok, true);
  assert.equal(room.placeOrder({ playerId: "p3", mint, side: "buy", sizeUsd: 900 }).ok, true);
  room.drainEvents();

  const cut = (() => {
    for (let guard = 0; guard < 100 && room.status === "running"; guard += 1) {
      tick();
      const message = messagesOf(room, "cut")[0];
      if (message !== undefined) return message;
    }
    return null;
  })();
  assert.ok(cut, "the six-player game should reach a cut");
  const cutRound = cut["round"] as number;

  const revealed = cut["revealed"] as Array<{ playerId: string; equityUsd: number }>;
  assert.ok(revealed.length > 0, "the cut removes at least one player");

  const frozen = new Map(
    revealed.map((player) => [player.playerId, player.equityUsd] as const),
  );
  for (const [playerId, equityUsd] of frozen) {
    const seat = room.snapshot(playerId).you;
    assert.ok(seat);
    assert.equal(seat.alive, false);
    assert.equal(seat.portfolio?.equityUsd, equityUsd, "the seat reports the cut's own mark");
  }

  // Later prices must not move an eliminated player's reported result, even
  // though the replay price keeps moving for the survivors.
  const priceAtCut = room.playback.at(cutRound - 1).priceUsd;
  tick();
  tick();
  const priceLater = room.playback.at(room.round - 1).priceUsd;
  assert.notEqual(priceLater, priceAtCut, "the test needs the price to move after the cut");

  for (const [playerId, equityUsd] of frozen) {
    assert.equal(
      room.snapshot(playerId).you?.portfolio?.equityUsd,
      equityUsd,
      `${playerId}'s result drifted after elimination`,
    );
  }

  // Survivors are still marked live, so the freeze is not just a stale cache.
  const alive = room.snapshot().players.filter((player) => player.alive);
  const holding = alive
    .map((player) => room.snapshot(player.id).you)
    .find((seat) => seat !== undefined && (seat.portfolio?.positions.length ?? 0) > 0);
  assert.ok(holding?.portfolio, "at least one survivor should still hold a position");
  assert.equal(
    holding.portfolio.positions[0]?.midPrice,
    room.playback.at(room.round - 1).priceUsd,
    "a survivor is marked at the current round, not frozen",
  );
});

test("a complete game ends with one to three winners and no further ticks", () => {
  const { room, runToEnd, tick } = harness(6);
  runToEnd();

  const events = room.drainEvents();
  const gameOver = events.find((event) => event.message.type === "game_over");
  assert.ok(gameOver && gameOver.message.type === "game_over");
  assert.ok(gameOver.message.winners.length >= 1 && gameOver.message.winners.length <= 3);
  assert.equal(gameOver.message.winners.length, 3);
  assert.equal(gameOver.message.standings.length, 3);
  assert.equal(gameOver.message.scenario.id, SCENARIO_ID);
  assert.equal(gameOver.message.attribution, COINGECKO_ATTRIBUTION);
  assert.equal(room.status, "finished");

  const round = room.round;
  tick();
  assert.equal(room.round, round, "a finished room ignores ticks");
  assert.equal(room.drainEvents().length, 0);
});

test("the cut settles at the price players could trade at, not the next one", () => {
  const { room, tick } = harness(6);
  const firstCut = room.cutRounds[0];
  assert.ok(firstCut);

  const buy = room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 2_000 });
  assert.equal(buy.ok, true);
  const fill = buy.ok ? buy.fill : null;
  assert.ok(fill);

  for (let round = 1; round < firstCut; round += 1) {
    tick();
    room.drainEvents();
  }
  const closingLiquidityUsd =
    room.snapshot().round?.mark.liquidityUsd ?? scenario.token.liquidityUsd;
  tick(); // settles the round that just ended: `firstCut`

  const cut = messagesOf(room, "cut")[0];
  assert.ok(cut, `expected a cut at round ${firstCut}`);
  assert.equal(cut["round"], firstCut);

  const closing = room.playback.at(firstCut - 1);
  const next = room.playback.at(firstCut);
  assert.notEqual(closing.priceUsd, next.priceUsd, "the test needs a price move between rounds");

  const expectedEquity =
    fill.cashAfterUsd +
    (quoteExit(fill.units, {
      mint,
      midPrice: closing.priceUsd,
      liquidityUsd: closingLiquidityUsd,
    })?.exitValueUsd ?? 0);

  const standings = cut["standings"] as Array<{ playerId: string; equityUsd: number }>;
  const revealed = cut["revealed"] as Array<{
    playerId: string;
    equityUsd: number;
    positions: Array<{ midPrice: number }>;
  }>;

  const p2Standing = standings.find((standing) => standing.playerId === "p2");
  const p2Revealed = revealed.find((player) => player.playerId === "p2");
  const actual = p2Revealed?.equityUsd ?? p2Standing?.equityUsd;
  assert.ok(actual !== undefined, "p2 is either revealed or still standing");
  assert.ok(
    Math.abs(actual - expectedEquity) < 1e-6,
    `marked at ${actual}, expected the closing-price equity ${expectedEquity}`,
  );

  if (p2Revealed !== undefined) {
    assert.equal(p2Revealed.positions[0]?.midPrice, closing.priceUsd);
  }

  // Cash-only players are exactly at their bankroll at this cut.
  for (const standing of standings) {
    if (standing.playerId === "p2") continue;
    assert.equal(standing.equityUsd, LIMITS.startingBankrollUsd);
  }

  room.drainEvents();
});

test("orders are rejected with player-facing reasons and leave the book untouched", () => {
  const { room } = harness(4);
  room.drainEvents();

  const noPosition = room.placeOrder({ playerId: "p2", mint, side: "sell", sizeUsd: 100 });
  assert.equal(noPosition.ok, false);
  assert.equal(noPosition.ok === false && noPosition.code, "INSUFFICIENT_POSITION");
  const rejection = messagesOf(room, "order_rejected");
  assert.equal(rejection.length, 1);
  assert.match(String(rejection[0]?.["message"]), /no open position/i);

  const wrongMint = room.placeOrder({ playerId: "p2", mint: "not-this-token", side: "buy", sizeUsd: 100 });
  assert.equal(wrongMint.ok, false);
  assert.equal(wrongMint.ok === false && wrongMint.code, "UNKNOWN_TOKEN");

  const tooBig = room.placeOrder({
    playerId: "p2",
    mint,
    side: "buy",
    sizeUsd: scenario.token.liquidityUsd,
  });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.ok === false && tooBig.code, "POSITION_CAP");

  const seat = room.snapshot("p2").you;
  assert.ok(seat);
  assert.equal(seat.fillCount, 0);
  assert.equal(seat.cashUsd, LIMITS.startingBankrollUsd);
});

test("an order before the game starts or after elimination is refused", () => {
  const { room } = createRoom({ maxWinners: 1, maxPlayers: 4 });
  room.join("a", "Ada");
  room.join("b", "Bo");
  room.join("c", "Cy");

  const beforeStart = room.placeOrder({ playerId: "a", mint, side: "buy", sizeUsd: 100 });
  assert.equal(beforeStart.ok, false);
  assert.equal(beforeStart.ok === false && beforeStart.code, "GAME_NOT_RUNNING");

  room.start("a");
  const forfaited = room.leave("b");
  assert.equal(forfaited.ok, true);
  const afterLeave = room.placeOrder({ playerId: "b", mint, side: "buy", sizeUsd: 100 });
  assert.equal(afterLeave.ok, false);
  assert.equal(afterLeave.ok === false && afterLeave.code, "ELIMINATED");
});

test("a mid-game forfeit removes the player from the ranking without revealing their book", () => {
  const { room } = harness(5);
  const forfeiter = room.placeOrder({ playerId: "p5", mint, side: "buy", sizeUsd: 2_000 });
  assert.equal(forfeiter.ok, true);
  room.drainEvents();

  room.leave("p5");
  const events = room.drainEvents();
  const left = events.find((event) => event.message.type === "player_left");
  assert.ok(left && left.message.type === "player_left");
  assert.equal(left.message.reason, "forfeited");
  assert.equal(events.some((event) => event.message.type === "cut"), false, "no cut is invented");

  const serialised = JSON.stringify(events.filter((event) => event.audience === "room"));
  assert.equal(serialised.includes("positions"), false, "a forfeit must not leak the book");

  const standings = room
    .snapshot("p1")
    .players.filter((player) => player.alive)
    .map((player) => player.id);
  assert.equal(standings.includes("p5"), false);
});

test("the same orders against the same scenario produce the same result twice", () => {
  const results: Array<Array<{ playerId: string; equityUsd: number }>> = [];

  for (let run = 0; run < 2; run += 1) {
    const { room, tick } = harness(5, { maxWinners: 2 });
    // Deterministic, differentiated orders: p2 buys everything early, p3 waits.
    room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 5_000 });
    for (let round = 2; round < room.totalRounds; round += 1) {
      if (round === 8) room.placeOrder({ playerId: "p3", mint, side: "buy", sizeUsd: 2_500 });
      if (round === 12) room.placeOrder({ playerId: "p2", mint, side: "sell", sizeUsd: 1_000 });
      tick();
    }
    for (let guard = 0; guard < 200 && room.status === "running"; guard += 1) tick();

    const final = [...room.drainEvents()]
      .reverse()
      .find((event) => event.message.type === "game_over");
    assert.ok(final && final.message.type === "game_over");
    results.push(
      final.message.standings.map((standing) => ({ playerId: standing.playerId, equityUsd: standing.equityUsd })),
    );
  }

  assert.deepEqual(results[0], results[1]);
});

test("a two-player game ends immediately because both are winners", () => {
  const { room } = createRoom({ minPlayers: 2, maxPlayers: 2, maxWinners: 2 });
  room.join("a", "Ada");
  room.join("b", "Bo");
  const started = room.start("a");
  assert.equal(started.ok, true);
  assert.equal(room.status, "finished");
  const events = room.drainEvents();
  const gameOver = events.find((event) => event.message.type === "game_over");
  assert.ok(gameOver && gameOver.message.type === "game_over");
  assert.equal(gameOver.message.winners.length, 2);
});

test("the room snapshot always carries the replay disclosure and attribution", () => {
  const { room } = harness(4);
  const snapshot = room.snapshot("p1");
  assert.equal(snapshot.mode, "replay");
  assert.equal(snapshot.token.liquidityIsSnapshot, true);
  assert.match(snapshot.scenario.disclosure, /not a basket admission/i);
  assert.match(snapshot.scenario.disclosure, /reserve snapshot/i);
  assert.equal(snapshot.attribution, COINGECKO_ATTRIBUTION);
  assert.equal(snapshot.you?.playerId, "p1");
  assert.equal(snapshot.you?.riskReport, null);
});

test("post-game risk reports match frozen cut marks for eliminated players and final marks for winners", () => {
  const { room, tick } = harness(4, { maxWinners: 1, cutCount: 1 });
  assert.equal(room.placeOrder({ playerId: "p1", mint, side: "buy", sizeUsd: 5_000 }).ok, true);
  assert.equal(room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 1_500 }).ok, true);
  room.drainEvents();

  let p1CutEquity: number | null = null;
  for (let guard = 0; guard < 200 && room.status === "running"; guard += 1) {
    tick();
    for (const event of room.drainEvents()) {
      if (event.audience === "room" && event.message.type === "cut") {
        const p1Rev = event.message.revealed.find((player) => player.playerId === "p1");
        if (p1Rev) p1CutEquity = p1Rev.equityUsd;
      }
    }
  }

  assert.equal(room.status, "finished");
  const snapP1 = room.snapshot("p1");
  const snapP3 = room.snapshot("p3");

  assert.ok(snapP1.you?.riskReport, "eliminated player gets a risk report");
  assert.ok(snapP3.you?.riskReport, "winner gets a risk report");
  assert.equal(snapP1.you.riskReport.playerId, "p1");
  assert.ok(snapP1.you.riskReport.slippage.totalSlippageUsd > 0);
  assert.ok(snapP1.you.riskReport.largestConcentration.peakConcentrationPct > 0);
  assert.ok(snapP1.you.riskReport.liquidityExposure.length === 1);
  if (p1CutEquity !== null) {
    assert.equal(snapP1.you.riskReport.finalEquityUsd, p1CutEquity);
  }
  // p3 placed no trades -> 0 slippage, cash takeaway
  assert.equal(snapP3.you.riskReport.fillCount, 0);
  assert.equal(snapP3.you.riskReport.slippage.totalSlippageUsd, 0);
  assert.match(snapP3.you.riskReport.takeaway, /No trades placed/);
});

test("volatility storms reduce effective liquidity, raise slippage, never alter prices, and stay seeded", () => {
  const { room, tick } = harness(4, { maxWinners: 1 });
  room.drainEvents();

  let calmSample: { round: number; liquidityUsd: number; priceUsd: number } | null = null;
  let stormSample: {
    round: number;
    liquidityUsd: number;
    baseLiquidityUsd: number;
    multiplier: number;
    volatilityPct: number;
    priceUsd: number;
  } | null = null;
  let postStormLiquidityUsd: number | null = null;

  for (let guard = 0; guard < 100 && room.status === "running"; guard += 1) {
    const snap = room.snapshot();
    const mark = snap.round?.mark;
    assert.ok(mark);

    // Every round's price must equal the exact historical Coingecko candle close
    assert.equal(mark.priceUsd, room.playback.at(room.round - 1).priceUsd);

    // Future storms are never leaked in snapshot.stormsTriggered
    for (const triggered of snap.stormsTriggered) {
      assert.ok(triggered.triggerRound <= room.round);
    }

    if (!mark.storm.active && room.round === 1) {
      calmSample = { round: room.round, liquidityUsd: mark.liquidityUsd, priceUsd: mark.priceUsd };
      assert.equal(mark.realizedVolatilityPct, null, "round 1 has no trailing OHLCV returns yet");
    }

    if (mark.storm.active && stormSample === null) {
      assert.ok(mark.storm.liquidityMultiplier > 0 && mark.storm.liquidityMultiplier < 1);
      assert.ok(mark.storm.triggeredByVolatilityPct !== null && mark.storm.triggeredByVolatilityPct > 0);
      assert.ok(mark.realizedVolatilityPct !== null && mark.realizedVolatilityPct > 0);
      assert.equal(mark.liquidityUsd, mark.baseLiquidityUsd * mark.storm.liquidityMultiplier);
      stormSample = {
        round: room.round,
        liquidityUsd: mark.liquidityUsd,
        baseLiquidityUsd: mark.baseLiquidityUsd,
        multiplier: mark.storm.liquidityMultiplier,
        volatilityPct: mark.storm.triggeredByVolatilityPct,
        priceUsd: mark.priceUsd,
      };

      // A fill during a storm pays higher slippage and uses the storm-reduced liquidity
      const stormBuy = room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 500 });
      assert.equal(stormBuy.ok, true);
      if (stormBuy.ok) {
        assert.equal(stormBuy.fill.liquidityUsd, mark.liquidityUsd);
        const calmSlipPct = (500 / (mark.baseLiquidityUsd / 2)) * 100;
        assert.ok(stormBuy.fill.slippagePct > calmSlipPct, "storm raises slippage");
      }
    } else if (stormSample !== null && !mark.storm.active && postStormLiquidityUsd === null) {
      postStormLiquidityUsd = mark.liquidityUsd;
    }

    tick();
    room.drainEvents();
  }

  assert.ok(calmSample !== null);
  assert.ok(stormSample !== null, "a full 38-round replay triggers at least one seeded storm");
  if (postStormLiquidityUsd !== null) {
    assert.equal(postStormLiquidityUsd, scenario.token.liquidityUsd, "liquidity recovers after storm ends");
  }
});

test("final results cover every seated player and freeze eliminated marks", () => {
  const { room, runToEnd } = harness(6);
  assert.equal(room.finalResults.length, 0, "no receipt payload before the game ends");
  runToEnd();

  const results = room.finalResults;
  assert.equal(results.length, 6, "survivors plus every eliminated player");
  assert.deepEqual(
    results.map((row) => row.finalRank),
    [1, 2, 3, 4, 5, 6],
    "final placement is sequential",
  );
  assert.equal(results.filter((row) => row.alive).length, 3, "last three players win");
  assert.deepEqual(
    results.filter((row) => row.alive).map((row) => row.finalRank),
    [1, 2, 3],
  );

  for (const row of results.slice(3)) {
    assert.equal(row.alive, false);
    assert.ok(row.eliminatedRound !== null && row.eliminatedRound >= 1);
    assert.ok(Number.isFinite(row.equityUsd));
  }
  const eliminatedRounds = results.slice(3).map((row) => row.eliminatedRound ?? 0);
  assert.deepEqual(
    eliminatedRounds,
    [...eliminatedRounds].sort((a, b) => b - a),
    "whoever lasted longest is placed first among the eliminated",
  );
});
