/**
 * End-to-end over real sockets: one GameServer, real ws clients, a complete
 * replay game. This is the same path the web app and the bot script use, so a
 * routing or lifecycle bug shows up here rather than in the browser.
 */

import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import {
  PROTOCOL_VERSION,
  isPrivateServerMessage,
  type ClientMessage,
  type ServerMessage,
} from "@chum/protocol";
import WebSocket from "ws";
import { GameServer } from "../src/server.js";
import { unavailableMemoReceipt, type StandingsReceiptWriter } from "../src/receipt.js";

type MessageOf<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;

class TestClient {
  readonly messages: ServerMessage[] = [];
  readonly socket: WebSocket;
  readonly closed: Promise<void>;
  closeCode: number | null = null;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    this.closed = new Promise<void>((resolve) => {
      socket.once("close", (code) => {
        this.closeCode = code;
        resolve();
      });
    });
    socket.on("message", (data) => {
      const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
      this.messages.push(JSON.parse(text) as ServerMessage);
    });
  }

  static connect(url: string): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const client = new TestClient(socket);
      socket.once("open", () => resolve(client));
      socket.once("error", reject);
    });
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  sendRaw(body: unknown): void {
    this.socket.send(JSON.stringify(body));
  }

  /** Index to wait from, so a second `room_list` is not satisfied by the first. */
  mark(): number {
    return this.messages.length;
  }

  async waitFor<T extends ServerMessage["type"]>(
    type: T,
    timeoutMs = 8_000,
    from = 0,
  ): Promise<MessageOf<T>> {
    const startedAt = Date.now();
    while (true) {
      for (let index = this.messages.length - 1; index >= from; index -= 1) {
        const message = this.messages[index];
        if (message !== undefined && message.type === type) return message as MessageOf<T>;
      }
      if (Date.now() - startedAt > timeoutMs) {
        const seen = [...new Set(this.messages.map((message) => message.type))].join(", ");
        throw new Error(`timed out waiting for ${type}; saw: ${seen}`);
      }
      await sleep(5);
    }
  }

  async waitForClose(timeoutMs = 3_000): Promise<number | null> {
    const startedAt = Date.now();
    while (this.socket.readyState !== WebSocket.CLOSED) {
      if (Date.now() - startedAt > timeoutMs) throw new Error("socket did not close");
      await sleep(5);
    }
    return this.closeCode;
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    this.socket.close(1000, "test done");
    await this.waitForClose().catch(() => null);
  }
}

test("a full game runs over sockets and never sends a player another player's book", async () => {
  const server = new GameServer({
    port: 0,
    // The game lasts window/speed (about 1.85s here) whatever the tick size, so
    // a fast tick means more rounds rather than a shorter game.
    tickMs: 50,
    speed: 46_800,
    minPlayers: 2,
    maxPlayers: 2,
    maxWinners: 1,
    log: () => {},
  });
  const { url, port } = await server.listen();

  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    const body = (await health.json()) as { ok: boolean; mode: string; scenarios: string[] };
    assert.equal(body.ok, true);
    assert.equal(body.mode, "replay");
    assert.ok(body.scenarios.length >= 2, "both approved scenarios are served");

    const ada = await TestClient.connect(url);
    const welcomeA = await ada.waitFor("welcome");
    assert.equal(welcomeA.protocolVersion, PROTOCOL_VERSION);
    assert.equal(welcomeA.limits.minPlayers, 2);

    ada.send({
      type: "create_room",
      scenarioId: welcomeA.scenarios[0]?.id ?? "",
      displayName: "Ada",
      maxPlayers: 2,
    });
    const adaState = await ada.waitFor("room_state");
    const roomId = adaState.room.id;
    assert.equal(adaState.room.status, "lobby");
    assert.equal(adaState.room.players[0]?.displayName, "Ada");
    assert.equal(adaState.room.you?.playerId, welcomeA.playerId);
    assert.match(adaState.room.scenario.disclosure, /not a basket admission/i);

    const bo = await TestClient.connect(url);
    const welcomeB = await bo.waitFor("welcome");
    bo.send({ type: "join_room", roomId, displayName: "Bo" });
    const boState = await bo.waitFor("room_state");
    assert.equal(boState.room.players.length, 2);
    assert.equal(boState.room.players[1]?.displayName, "Bo");
    assert.equal(boState.room.you?.playerId, welcomeB.playerId);

    // A malformed frame is answered with an error, never a dropped connection.
    bo.sendRaw({ type: "drop_table" });
    const protocolError = await bo.waitFor("error");
    assert.equal(protocolError.code, "UNKNOWN_TYPE");

    ada.send({ type: "start_game" });
    const firstRound = await ada.waitFor("round_started");
    assert.equal(firstRound.round, 1);
    assert.equal(
      firstRound.totalRounds,
      38,
      "86.46M ms of window at 2.34M ms per tick is 37 ticks plus the opening mark",
    );

    ada.send({
      type: "place_order",
      mint: firstRound.mark.mint,
      side: "buy",
      sizeUsd: 500,
      clientOrderId: "ada:1",
    });
    const ack = await ada.waitFor("order_ack");
    assert.equal(ack.clientOrderId, "ada:1");
    assert.equal(ack.fill.side, "buy");
    assert.ok(ack.fill.slippagePct > 0);

    const over = await ada.waitFor("game_over", 20_000);
    assert.ok(over.winners.length >= 1 && over.winners.length <= 1);
    assert.equal(over.roundsPlayed, over.totalRounds);
    assert.equal(over.attribution.startsWith("Data provided by CoinGecko"), true);

    const adaReport = await ada.waitFor("risk_report", 5_000);
    const boReport = await bo.waitFor("risk_report", 5_000);
    assert.equal(adaReport.report.playerId, welcomeA.playerId);
    assert.equal(boReport.report.playerId, welcomeB.playerId);
    assert.ok(adaReport.report.slippage.totalSlippageUsd > 0);
    assert.equal(boReport.report.slippage.totalSlippageUsd, 0);

    // Private traffic is addressed to its owner only.
    for (const message of ada.messages) {
      if (message.type === "portfolio") {
        assert.equal(message.portfolio.playerId, welcomeA.playerId);
      }
      if (message.type === "room_state") {
        assert.equal(message.room.you?.playerId, welcomeA.playerId);
      }
      if (message.type === "risk_report") {
        assert.equal(message.report.playerId, welcomeA.playerId);
      }
    }
    for (const message of bo.messages) {
      if (message.type === "portfolio") {
        assert.equal(message.portfolio.playerId, welcomeB.playerId);
      }
      if (message.type === "risk_report") {
        assert.equal(message.report.playerId, welcomeB.playerId);
      }
    }
    assert.equal(
      bo.messages.some((message) => message.type === "order_ack"),
      false,
      "Bo never receives Ada's fill",
    );

    // Public traffic never carries a book outside a cut. Private frames are the
    // owner's own portfolio, which is the point of them.
    for (const message of ada.messages) {
      if (message.type === "cut" || isPrivateServerMessage(message)) continue;
      const json = JSON.stringify(message);
      assert.equal(json.includes('"positions"'), false, `${message.type} leaked positions`);
      assert.equal(json.includes('"fills"'), false, `${message.type} leaked fills`);
    }

    const cuts = ada.messages.filter((message) => message.type === "cut");
    assert.ok(cuts.length >= 1);
    for (const message of bo.messages) {
      if (message.type !== "cut") continue;
      const eliminated = new Set(message.revealed.map((player) => player.playerId));
      for (const player of message.revealed) {
        assert.ok(
          message.standings.some((standing) => standing.playerId === player.playerId),
          "a revealed player was ranked at that cut",
        );
      }
      const survivors = message.standings.filter((standing) => !eliminated.has(standing.playerId));
      assert.equal(
        survivors.length,
        message.standings.length - message.revealed.length,
        "the reveal covers exactly the players it removed",
      );
    }

    await Promise.all([ada.close(), bo.close()]);
  } finally {
    await server.close();
  }
});

test("a seat can be resumed with its token, and only its token", async () => {
  const server = new GameServer({
    port: 0,
    tickMs: 5_000,
    minPlayers: 2,
    maxPlayers: 4,
    log: () => {},
  });
  const { url } = await server.listen();

  try {
    const ada = await TestClient.connect(url);
    const welcomeA = await ada.waitFor("welcome");
    ada.send({
      type: "create_room",
      scenarioId: welcomeA.scenarios[0]?.id ?? "",
      displayName: "Ada",
    });
    const state = await ada.waitFor("room_state");
    const roomId = state.room.id;

    const intruder = await TestClient.connect(url);
    await intruder.waitFor("welcome");
    intruder.send({
      type: "join_room",
      roomId,
      resume: { playerId: welcomeA.playerId, sessionToken: "not-the-token" },
    });
    const denied = await intruder.waitFor("error");
    assert.equal(denied.code, "INVALID_FIELD");
    await intruder.close();

    const resumed = await TestClient.connect(url);
    await resumed.waitFor("welcome");
    resumed.send({
      type: "join_room",
      roomId,
      resume: { playerId: welcomeA.playerId, sessionToken: welcomeA.sessionToken },
    });
    const resumedState = await resumed.waitFor("room_state");
    assert.equal(resumedState.room.you?.playerId, welcomeA.playerId);
    assert.equal(resumedState.room.players.length, 1, "resuming does not add a seat");

    const replacedCode = await ada.waitForClose();
    assert.equal(replacedCode, 4001, "the stale socket is closed when the seat moves");

    await resumed.close();
  } finally {
    await server.close();
  }
});

test("room list, leaving and re-joining work through the lobby", async () => {
  const server = new GameServer({ port: 0, tickMs: 5_000, minPlayers: 2, log: () => {} });
  const { url } = await server.listen();

  try {
    const ada = await TestClient.connect(url);
    const welcome = await ada.waitFor("welcome");
    ada.send({ type: "create_room", scenarioId: welcome.scenarios[0]?.id ?? "", displayName: "Ada" });
    const created = await ada.waitFor("room_state");
    const roomId = created.room.id;

    ada.send({ type: "list_rooms" });
    const list = await ada.waitFor("room_list");
    assert.equal(list.rooms.length, 1);
    assert.equal(list.rooms[0]?.id, roomId);
    assert.equal(list.rooms[0]?.playerCount, 1);

    const markBeforeLeave = ada.mark();
    ada.send({ type: "leave_room" });
    const afterLeave = await ada.waitFor("room_list", 8_000, markBeforeLeave);
    assert.equal(afterLeave.rooms.length, 0, "the empty lobby room is dropped");

    const again = await TestClient.connect(url);
    await again.waitFor("welcome");
    again.send({ type: "join_room", roomId, displayName: "Bo" });
    const missing = await again.waitFor("error");
    assert.equal(missing.code, "ROOM_NOT_FOUND");

    await Promise.all([ada.close(), again.close()]);
  } finally {
    await server.close();
  }
});

test("game end broadcasts a memo receipt built from the full final standings", async () => {
  const captured: Parameters<StandingsReceiptWriter["write"]>[0][] = [];
  const signature = "3".repeat(88);
  const writer: StandingsReceiptWriter = {
    enabled: true,
    feePayer: "FakeDevnetFeePayer1111111111111111111111111",
    rpcHost: "api.devnet.solana.com",
    write: async (input) => {
      captured.push(input);
      return {
        ...unavailableMemoReceipt(input, "stubbed"),
        status: "sent",
        signature,
        explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
        feePayer: "FakeDevnetFeePayer1111111111111111111111111",
        sentAt: "2026-12-14T04:10:00.000Z",
      };
    },
  };

  const server = new GameServer({
    port: 0,
    tickMs: 50,
    speed: 46_800,
    minPlayers: 2,
    maxPlayers: 2,
    maxWinners: 1,
    receiptWriter: writer,
    log: () => {},
  });
  const { url } = await server.listen();

  try {
    const ada = await TestClient.connect(url);
    const welcome = await ada.waitFor("welcome");
    ada.send({
      type: "create_room",
      scenarioId: welcome.scenarios[0]?.id ?? "",
      displayName: "Ada",
      maxPlayers: 2,
    });
    const created = await ada.waitFor("room_state");
    const roomId = created.room.id;

    const bo = await TestClient.connect(url);
    await bo.waitFor("welcome");
    bo.send({ type: "join_room", roomId, displayName: "Bo" });
    await bo.waitFor("room_state");

    ada.send({ type: "start_game" });
    const over = await ada.waitFor("game_over", 20_000);
    const memo = await bo.waitFor("memo_receipt", 5_000);

    assert.equal(memo.roomId, roomId);
    assert.equal(memo.receipt.status, "sent");
    assert.equal(memo.receipt.signature, signature);
    assert.equal(memo.receipt.explorerUrl, `https://explorer.solana.com/tx/${signature}?cluster=devnet`);
    assert.match(memo.receipt.standingsHash, /^[0-9a-f]{64}$/);
    assert.match(memo.receipt.memo, new RegExp(`room=${roomId}`));
    assert.equal(memo.receipt.playerCount, 2);
    assert.equal(memo.receipt.round, over.roundsPlayed);

    assert.equal(captured.length, 1, "the receipt is written once per room");
    assert.equal(captured[0]?.standings.length, 2, "eliminated players are part of the hash");
    assert.deepEqual(
      captured[0]?.standings.map((row) => row.finalRank),
      [1, 2],
    );

    await Promise.all([ada.close(), bo.close()]);
  } finally {
    await server.close();
  }
});
