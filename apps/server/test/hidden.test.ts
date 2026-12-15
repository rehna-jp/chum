/**
 * The hidden-position invariant, asserted over a whole game.
 *
 * This is the test that would catch a leak: it records every message the room
 * would send, splits it by audience, and proves that no broadcast ever carries a
 * position, a cash balance or a fill, and that no private message carries
 * anybody's book but the recipient's.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, tokenMint as mint } from "./helpers.js";
import type { RoomEvent } from "../src/room.js";

const PUBLIC_TYPES_WITH_POSITIONS = new Set(["cut"]);

test("no broadcast reveals positions, cash or fills during a full game", () => {
  const { room, tick } = harness(5);
  const recorded: RoomEvent[] = [];
  const collect = (): void => {
    recorded.push(...room.drainEvents());
  };
  collect();

  // Everyone trades differently, so a leak would be visible in the payloads.
  assert.equal(room.placeOrder({ playerId: "p1", mint, side: "buy", sizeUsd: 250, clientOrderId: "p1:1" }).ok, true);
  assert.equal(room.placeOrder({ playerId: "p2", mint, side: "buy", sizeUsd: 3_000, clientOrderId: "p2:1" }).ok, true);
  assert.equal(room.placeOrder({ playerId: "p4", mint, side: "buy", sizeUsd: 1_200, clientOrderId: "p4:1" }).ok, true);
  collect();

  for (let guard = 0; guard < 500 && room.status === "running"; guard += 1) {
    tick();
    if (room.round === 5) {
      room.placeOrder({ playerId: "p3", mint, side: "buy", sizeUsd: 800, clientOrderId: "p3:1" });
    }
    if (room.round === 6) {
      room.placeOrder({ playerId: "p4", mint, side: "sell", sizeUsd: 200, clientOrderId: "p4:2" });
    }
    collect();
  }

  assert.equal(room.status, "finished");
  const broadcasts = recorded.filter((event) => event.audience === "room");
  const privates = recorded.filter((event) => event.audience === "player");

  assert.ok(broadcasts.length > 20, "a full game produces plenty of public traffic");
  assert.ok(privates.length > 20, "and plenty of private traffic");

  for (const event of broadcasts) {
    if (PUBLIC_TYPES_WITH_POSITIONS.has(event.message.type)) continue;
    const json = JSON.stringify(event.message);
    assert.equal(json.includes('"positions"'), false, `${event.message.type} leaked a position`);
    assert.equal(json.includes('"fills"'), false, `${event.message.type} leaked fills`);
    assert.equal(json.includes('"cashUsd"'), false, `${event.message.type} leaked a cash balance`);
    assert.equal(json.includes('"portfolio"'), false, `${event.message.type} leaked a portfolio`);
    assert.equal(json.includes('"riskReport"'), false, `${event.message.type} leaked a risk report`);
  }

  // A cut may reveal positions, but only of players it eliminated.
  const cuts = broadcasts.filter((event) => event.message.type === "cut");
  assert.ok(cuts.length >= 2);
  for (const event of cuts) {
    if (event.message.type !== "cut") continue;
    const revealed = event.message.revealed;
    for (const player of revealed) {
      assert.ok(
        event.message.standings.some((standing) => standing.playerId === player.playerId),
        "a revealed player was ranked at this cut",
      );
      assert.equal(typeof player.displayName, "string");
      assert.ok(Array.isArray(player.positions));
    }
    // The survivors of this cut are exactly the ranked players not revealed.
    const eliminated = new Set(revealed.map((player) => player.playerId));
    const survivors = event.message.standings.filter((standing) => !eliminated.has(standing.playerId));
    assert.equal(survivors.length, event.message.standings.length - revealed.length);
    assert.ok(survivors.length >= 1);
  }

  // Nobody is revealed twice across the whole game.
  const revealedIds = cuts.flatMap((event) =>
    event.message.type === "cut" ? event.message.revealed.map((player) => player.playerId) : [],
  );
  assert.equal(new Set(revealedIds).size, revealedIds.length);

  // Private messages only ever describe the recipient.
  for (const event of privates) {
    if (event.audience !== "player") continue;
    const message = event.message;
    switch (message.type) {
      case "portfolio":
        assert.equal(message.portfolio.playerId, event.playerId, "a portfolio was sent to the wrong socket");
        break;
      case "room_state":
        assert.equal(message.room.you?.playerId, event.playerId, "room_state carried the wrong seat");
        break;
      case "order_ack":
        assert.ok(
          message.clientOrderId?.startsWith(`${event.playerId}:`) ?? false,
          `an order ack for ${String(message.clientOrderId)} reached ${event.playerId}`,
        );
        break;
      case "order_rejected":
        assert.ok(
          message.clientOrderId?.startsWith(`${event.playerId}:`) ?? false,
          "an order rejection reached the wrong player",
        );
        break;
      case "risk_report":
        assert.equal(message.report.playerId, event.playerId, "a risk report was sent to the wrong socket");
        break;
      default:
        assert.fail(`unexpected private message type ${message.type}`);
    }
  }

  const reports = privates.filter(
    (event) => event.audience === "player" && event.message.type === "risk_report",
  );
  assert.equal(reports.length, 5, "every player receives their own private risk report at finish");
});

test("each player receives one portfolio per round they are alive for", () => {
  const { room, tick } = harness(4);

  const byRound = new Map<number, Set<string>>();
  const collect = (): void => {
    for (const event of room.drainEvents()) {
      if (event.audience !== "player" || event.message.type !== "portfolio") continue;
      const round = event.message.round;
      const playerId = event.message.portfolio.playerId;
      const seated = byRound.get(round) ?? new Set<string>();
      assert.equal(seated.has(playerId), false, `duplicate portfolio for ${playerId} in round ${round}`);
      seated.add(playerId);
      byRound.set(round, seated);
    }
  };

  collect();
  for (let guard = 0; guard < 500 && room.status === "running"; guard += 1) {
    tick();
    collect();
  }

  assert.equal(room.status, "finished");
  const rounds = [...byRound.entries()].sort((a, b) => a[0] - b[0]);
  assert.equal(rounds.length, room.totalRounds, "every round publishes a portfolio pass");
  assert.equal(rounds[0]?.[1].size, 4);

  for (let index = 1; index < rounds.length; index += 1) {
    const previous = rounds[index - 1]?.[1] ?? new Set<string>();
    const current = rounds[index]?.[1] ?? new Set<string>();
    assert.ok(current.size <= previous.size, "nobody comes back after being cut");
    for (const playerId of current) {
      assert.ok(previous.has(playerId), `${playerId} appeared after elimination`);
    }
  }

  // The final round is still played by everyone alive, then the last cut leaves
  // three winners; the room snapshot is the authority on who survived.
  assert.equal(rounds.at(-1)?.[1].size, 4);
  const survivors = room.snapshot().players.filter((player) => player.alive);
  assert.equal(survivors.length, 3, "three winners are the last players standing");
});

test("the room never puts another seat in a snapshot", () => {
  const { room } = harness(6);
  for (const playerId of ["p1", "p2", "p3", "p4", "p5", "p6"]) {
    const snapshot = room.snapshot(playerId);
    assert.equal(snapshot.you?.playerId, playerId);
    assert.equal(snapshot.players.length, 6);
    for (const player of snapshot.players) {
      assert.equal("cashUsd" in player, false);
      assert.equal("positions" in player, false);
    }
  }

  const anonymous = room.snapshot();
  assert.equal(anonymous.you, undefined);
  assert.equal(JSON.stringify(anonymous).includes('"you"'), false);
});
