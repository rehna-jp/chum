/**
 * Shared test harness: a real `Room` on a real cached scenario, driven by hand.
 * The clock is a counter, so a 37-round game runs instantly and reproducibly.
 */

import assert from "node:assert/strict";
import type { RoomLimits } from "../src/room.js";
import { Room } from "../src/room.js";
import { ScenarioCatalog, type ScenarioEntry } from "../src/scenarios.js";

export const SCENARIO_ID = "ponke-crash-2026-12-11";
export const TICK_MS = 5_000;
export const BASE_TIME = Date.parse("2026-12-14T00:00:00.000Z");

export const catalog = ScenarioCatalog.load();
export const scenario: ScenarioEntry = catalog.get(SCENARIO_ID);
export const tokenMint = scenario.token.mint;

export const LIMITS: RoomLimits = {
  minPlayers: 2,
  maxPlayers: 6,
  startingBankrollUsd: 10_000,
  cutCount: 1,
  maxWinners: 3,
  feeRate: 0.003,
  tickMs: TICK_MS,
};

export interface Harness {
  room: Room;
  tick(): void;
  now(): number;
  runToEnd(): void;
}

export function createRoom(
  overrides: Partial<RoomLimits> = {},
  playerCount = 0,
): { room: Room; clock: { value: number } } {
  const clock = { value: BASE_TIME };
  const { playback } = catalog.createPlayback(SCENARIO_ID, { tickMs: TICK_MS, speed: 480 });
  const room = new Room({
    id: "test-room",
    scenario: scenario.summary,
    token: scenario.token,
    playback,
    limits: {
      ...LIMITS,
      ...overrides,
      // A room cannot have more winners than seats; mirrors the server's clamp.
      maxWinners: Math.min(
        overrides.maxWinners ?? LIMITS.maxWinners,
        overrides.maxPlayers ?? LIMITS.maxPlayers,
      ),
    },
    now: () => clock.value,
  });
  for (let index = 1; index <= playerCount; index += 1) {
    const joined = room.join(`p${index}`, `Player ${index}`);
    assert.equal(joined.ok, true, `player ${index} should join`);
  }
  return { room, clock };
}

export function harness(playerCount: number, overrides: Partial<RoomLimits> = {}): Harness {
  const { room, clock } = createRoom(overrides, playerCount);
  const started = room.start("p1");
  assert.equal(started.ok, true, "the host should be able to start");

  const tick = (): void => {
    clock.value += TICK_MS;
    room.tick();
  };

  return {
    room,
    tick,
    now: () => clock.value,
    runToEnd(): void {
      for (let guard = 0; guard < 500 && room.status === "running"; guard += 1) tick();
      assert.equal(room.status, "finished", "the game should finish within the replay window");
    },
  };
}

/** All messages of one type currently queued on the room, without draining later ones twice. */
export function messagesOf<T extends string>(room: Room, type: T): Array<Record<string, unknown>> {
  return room
    .drainEvents()
    .filter((event) => event.message.type === type)
    .map((event) => event.message as unknown as Record<string, unknown>);
}
