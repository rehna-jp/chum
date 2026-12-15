import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CutMessage,
  GameOverMessage,
  MemoReceipt,
  PortfolioFill,
  PortfolioMark,
  PublicPriceMark,
  PublicRoomState,
  RiskReport,
  WelcomeMessage,
} from "@chum/protocol";
import { INITIAL_ROOM_CLIENT_STATE, reduceRoomClientState } from "../src/lib/room-state";

function makeWelcome(): WelcomeMessage {
  return {
    type: "welcome",
    protocolVersion: 1,
    serverTime: "2026-12-14T04:00:00.000Z",
    playerId: "p1",
    sessionToken: "tok-1",
    authNonce: "nonce-1",
    solanaCluster: "devnet",
    projectName: "Chum",
    attribution: "Data provided by CoinGecko",
    scenarios: [],
    limits: { minPlayers: 4, maxPlayers: 16, maxRooms: 32 },
  };
}

function makeRoom(overrides: Partial<PublicRoomState> = {}): PublicRoomState {
  return {
    id: "ROOM1",
    mode: "replay",
    status: "running",
    hostId: "p1",
    createdAt: "2026-12-14T04:00:00.000Z",
    players: [
      { id: "p1", displayName: "Alice", joinIndex: 0, alive: true, connected: true, isHost: true },
      { id: "p2", displayName: "Bob", joinIndex: 1, alive: true, connected: true, isHost: false },
    ],
    minPlayers: 2,
    maxPlayers: 8,
    totalRounds: 38,
    startingBankrollUsd: 10_000,
    feeRate: 0.003,
    cutCount: 1,
    maxWinners: 1,
    cutRounds: [19, 38],
    tickMs: 5_000,
    stormSeed: "storm-seed",
    stormsTriggered: [],
    scenario: {
      id: "ponke-crash-2026-12-11",
      label: "PONKE — post-pump crash",
      kind: "crash",
      symbol: "PONKE",
      mint: "MintPonke",
      poolAddress: "PoolPonke",
      context: "Crash context",
      window: { start: "2026-12-11T20:00:00Z", end: "2026-12-12T20:00:00Z" },
      candleCount: 1169,
      changePct: -33.8,
      maxDrawdownPct: -39.4,
      maxRunupPct: 5.0,
      fetchedAt: "2026-12-14T02:00:00Z",
      source: "coingecko",
      attribution: "Data provided by CoinGecko",
      disclosure: "Snapshot disclosure",
    },
    token: {
      mint: "MintPonke",
      symbol: "PONKE",
      name: "PONKE",
      poolAddress: "PoolPonke",
      liquidityUsd: 800_000,
      liquidityFetchedAt: "2026-12-14T02:00:00Z",
      liquidityIsSnapshot: true,
      liquidityNote: "Snapshot only",
    },
    attribution: "Data provided by CoinGecko",
    round: {
      round: 1,
      totalRounds: 38,
      roundEndsAt: "2026-12-14T04:00:05.000Z",
      nextCutRound: 19,
      progress: 0,
      scenarioTime: "2026-12-11T20:00:00.000Z",
      mark: {
        mint: "MintPonke",
        priceUsd: 0.25,
        scenarioTime: "2026-12-11T20:00:00.000Z",
        candleTimestamp: "2026-12-11T20:00:00.000Z",
        markAgeMs: 0,
        holding: false,
        baseLiquidityUsd: 800_000,
        liquidityUsd: 800_000,
        realizedVolatilityPct: null,
        volatilitySampleCount: 0,
        storm: {
          active: false,
          liquidityMultiplier: 1,
          triggerRound: null,
          endsAtRound: null,
          roundsRemaining: 0,
          triggeredByVolatilityPct: null,
          seed: "storm-seed",
        },
        source: "coingecko:replay",
      },
    },
    you: {
      playerId: "p1",
      alive: true,
      connected: true,
      cashUsd: 10_000,
      fillCount: 0,
      portfolio: null,
    },
    ...overrides,
  };
}

test("room_state and round_started build markHistory without duplicates", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: makeWelcome(),
    nowMs: Date.parse("2026-12-14T03:59:59.000Z"),
  });
  assert.equal(state.clockOffsetMs, 1_000);

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });
  assert.equal(state.markHistory.length, 1);

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "round_started",
      roomId: "ROOM1",
      round: 2,
      totalRounds: 38,
      roundEndsAt: "2026-12-14T04:00:10.000Z",
      nextCutRound: 19,
      mark: {
        mint: "MintPonke",
        priceUsd: 0.24,
        scenarioTime: "2026-12-11T20:40:00.000Z",
        candleTimestamp: "2026-12-11T20:33:00.000Z",
        markAgeMs: 420_000,
        holding: true,
        baseLiquidityUsd: 800_000,
        liquidityUsd: 400_000,
        realizedVolatilityPct: 12.5,
        volatilitySampleCount: 24,
        storm: {
          active: true,
          liquidityMultiplier: 0.5,
          triggerRound: 2,
          endsAtRound: 6,
          roundsRemaining: 4,
          triggeredByVolatilityPct: 12.5,
          seed: "storm-seed",
        },
        source: "coingecko:replay",
      },
      serverTime: "2026-12-14T04:00:05.000Z",
    },
  });
  assert.equal(state.markHistory.length, 2);
  assert.equal(state.markHistory[1]?.holding, true);
  assert.equal(state.room?.round?.round, 2);
});

test("a seeded storm records volatility/liquidity and appends exactly one feed event", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });

  const stormMark: PublicPriceMark = {
    mint: "MintPonke",
    priceUsd: 0.24,
    scenarioTime: "2026-12-11T20:40:00.000Z",
    candleTimestamp: "2026-12-11T20:33:00.000Z",
    markAgeMs: 0,
    holding: false,
    baseLiquidityUsd: 800_000,
    liquidityUsd: 400_000,
    realizedVolatilityPct: 42.3,
    volatilitySampleCount: 30,
    storm: {
      active: true,
      liquidityMultiplier: 0.5,
      triggerRound: 2,
      endsAtRound: 5,
      roundsRemaining: 4,
      triggeredByVolatilityPct: 42.3,
      seed: "storm-seed",
    },
    source: "coingecko:replay",
  };

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "round_started",
      roomId: "ROOM1",
      round: 2,
      totalRounds: 38,
      roundEndsAt: "2026-12-14T04:00:10.000Z",
      nextCutRound: 19,
      mark: stormMark,
      serverTime: "2026-12-14T04:00:05.000Z",
    },
  });

  const point = state.markHistory.find((entry) => entry.round === 2);
  assert.equal(point?.storm.active, true);
  assert.equal(point?.storm.liquidityMultiplier, 0.5);
  assert.equal(point?.liquidityUsd, 400_000);
  assert.equal(point?.baseLiquidityUsd, 800_000);
  assert.equal(point?.realizedVolatilityPct, 42.3);
  assert.equal(point?.volatilitySampleCount, 30);

  const stormEvents = state.events.filter((event) => event.id === "storm-2");
  assert.equal(stormEvents.length, 1);
  assert.equal(stormEvents[0]?.kind, "warn");
  assert.match(stormEvents[0]!.text, /42\.3%/);
  assert.match(stormEvents[0]!.text, /0\.50×/);

  // Re-broadcasting the same storm round must not duplicate the feed event.
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "room_state",
      room: makeRoom({
        round: {
          round: 2,
          totalRounds: 38,
          roundEndsAt: "2026-12-14T04:00:10.000Z",
          nextCutRound: 19,
          progress: 0.03,
          scenarioTime: stormMark.scenarioTime,
          mark: stormMark,
        },
      }),
      serverTime: "2026-12-14T04:00:06.000Z",
    },
  });
  assert.equal(state.events.filter((event) => event.id === "storm-2").length, 1);
});

test("order_ack records fill receipt and updates viewer cash", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });
  state = reduceRoomClientState(state, { type: "order_submitted" });
  assert.equal(state.orderPending, true);

  const fill: PortfolioFill = {
    side: "buy",
    sizeUsd: 1000,
    midPrice: 0.25,
    priceBeforeFee: 0.250625,
    effectivePrice: 0.251376875,
    slippagePct: 0.25,
    slippageUsd: 2.5,
    feeRate: 0.003,
    feeUsd: 3.0075,
    grossUsd: 1002.5,
    totalUsd: 1005.5075,
    units: 4000,
    liquidityUsd: 800_000,
    reserveUsd: 400_000,
    positionCapUsd: 40_000,
    liquiditySharePct: 0.125,
    source: "coingecko:replay",
    timestamp: "2026-12-11T20:00:00.000Z",
    mint: "MintPonke",
    costBasisUsd: 1005.5075,
    realizedPnlUsd: 0,
    cashAfterUsd: 8994.4925,
  };

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "order_ack",
      roomId: "ROOM1",
      round: 1,
      clientOrderId: "c1",
      fill,
      serverTime: "2026-12-14T04:00:01.000Z",
    },
  });
  assert.equal(state.orderPending, false);
  assert.equal(state.fills.length, 1);
  assert.equal(state.lastReceipt?.fill.cashAfterUsd, 8994.4925);
  assert.equal(state.room?.you?.cashUsd, 8994.4925);
});

test("cut triggers activeReveal for eliminated players and preserves survivors hidden", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });

  const cut: CutMessage = {
    type: "cut",
    roomId: "ROOM1",
    round: 19,
    standings: [
      {
        playerId: "p1",
        displayName: "Alice",
        joinIndex: 0,
        rank: 1,
        sharedRank: 1,
        tied: false,
        equityUsd: 10_200,
        pnlUsd: 200,
        pnlPct: 2,
      },
      {
        playerId: "p2",
        displayName: "Bob",
        joinIndex: 1,
        rank: 2,
        sharedRank: 2,
        tied: false,
        equityUsd: 9_400,
        pnlUsd: -600,
        pnlPct: -6,
      },
    ],
    revealed: [
      {
        playerId: "p2",
        displayName: "Bob",
        rank: 2,
        sharedRank: 2,
        exitOrder: 1,
        equityUsd: 9_400,
        pnlUsd: -600,
        pnlPct: -6,
        cashUsd: 5_000,
        startingBankrollUsd: 10_000,
        positions: [],
        liquidationCostUsd: 25,
        unpricedMints: [],
      },
    ],
    cut: { requested: 1, applied: 1 },
    gameOver: true,
    serverTime: "2026-12-14T04:01:00.000Z",
  };

  state = reduceRoomClientState(state, { type: "server_message", message: cut });
  assert.equal(state.activeReveal?.round, 19);
  assert.equal(state.eliminatedByPlayerId["p2"]?.round, 19);
  assert.equal(state.eliminatedByPlayerId["p1"], undefined);

  const gameOver: GameOverMessage = {
    type: "game_over",
    roomId: "ROOM1",
    round: 19,
    totalRounds: 38,
    roundsPlayed: 19,
    winners: [cut.standings[0]!],
    standings: [cut.standings[0]!],
    scenario: makeRoom().scenario,
    attribution: "Data provided by CoinGecko",
    serverTime: "2026-12-14T04:01:00.000Z",
  };

  state = reduceRoomClientState(state, { type: "server_message", message: gameOver });
  assert.equal(state.room?.status, "finished");
  assert.equal(state.gameOver?.winners[0]?.displayName, "Alice");
  // Final cut reveal remains open until dismissed so user sees eliminated positions.
  assert.equal(state.activeReveal?.round, 19);

  state = reduceRoomClientState(state, { type: "dismiss_reveal" });
  assert.equal(state.activeReveal, null);
});

test("portfolio message updates both state.portfolio and room.you.portfolio", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });

  const mark: PortfolioMark = {
    playerId: "p1",
    joinIndex: 0,
    cashUsd: 5_000,
    positionsMidValueUsd: 5_200,
    positionsExitValueUsd: 5_050,
    equityUsd: 10_050,
    startingBankrollUsd: 10_000,
    pnlUsd: 50,
    pnlPct: 0.5,
    liquidationSlippageUsd: 130,
    liquidationFeeUsd: 20,
    liquidationCostUsd: 150,
    positions: [],
    unpricedMints: [],
  };

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "portfolio",
      roomId: "ROOM1",
      round: 3,
      portfolio: mark,
      serverTime: "2026-12-14T04:00:15.000Z",
    },
  });
  assert.equal(state.portfolio?.positionsMidValueUsd, 5_200);
  assert.equal(state.portfolio?.positionsExitValueUsd, 5_000 + 50);
  assert.equal(state.room?.you?.portfolio?.equityUsd, 10_050);
});

test("wallet_authed updates verifiedWallet on the client state", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: makeWelcome(),
  });
  assert.equal(state.verifiedWallet, null);

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "wallet_authed",
      playerId: "p1",
      wallet: "11111111111111111111111111111111",
      cluster: "devnet",
      serverTime: "2026-12-14T04:00:05.000Z",
    },
  });
  assert.equal(state.verifiedWallet, "11111111111111111111111111111111");
});

test("risk_report stores the player's post-game report and clears when leaving", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });
  assert.equal(state.riskReport, null);

  const report: RiskReport = {
    playerId: "p1",
    startingBankrollUsd: 10_000,
    finalEquityUsd: 9_850,
    finalCashUsd: 9_850,
    finalPnlUsd: -150,
    finalPnlPct: -1.5,
    fillCount: 2,
    slippage: {
      executedSlippageUsd: 39.61,
      executedSlippagePctOfBankroll: 0.3961,
      liquidationSlippageUsd: 0,
      liquidationSlippagePctOfBankroll: 0,
      totalSlippageUsd: 39.61,
      totalSlippagePctOfBankroll: 0.3961,
      executedFeeUsd: 6,
      liquidationFeeUsd: 0,
      totalFeeUsd: 6,
      totalExecutionCostUsd: 45.61,
      totalExecutionCostPctOfBankroll: 0.4561,
      fillCount: 2,
      assumption: "Constant-product AMM model",
    },
    largestConcentration: {
      mint: "MintPonke",
      symbol: "PONKE",
      peakConcentrationPct: 25,
      finalConcentrationPct: 0,
      liquidityUsd: 800_000,
      positionExitValueUsd: 2_500,
      portfolioEquityUsd: 10_000,
      observedAt: "2026-12-11T20:00:00.000Z",
      basis: "peak_during_game",
      assumption: "Exit value / equity",
    },
    liquidityExposure: [],
    maxPoolSharePct: 0.3125,
    liquidityExposureAssumption: "Mid / pool liquidity",
    decisions: {
      best: null,
      worst: null,
      totalRealizedPnlUsd: -150,
      totalMarkedPnlUsd: 0,
      evaluatedCount: 1,
      assumption: "Realized + marked PnL",
    },
    takeaway: "Finished down $150.00 (-1.5%) with 25.0% peak concentration.",
    unpricedMints: [],
  };

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "risk_report",
      roomId: "ROOM1",
      report,
      serverTime: "2026-12-14T04:05:00.000Z",
    },
  });
  assert.equal(state.riskReport?.finalEquityUsd, 9_850);
  assert.equal(state.room?.you?.riskReport?.takeaway, report.takeaway);

  state = reduceRoomClientState(state, { type: "left_room" });
  assert.equal(state.riskReport, null);
});

test("memo_receipt is kept on the room and announced without hiding later state", () => {
  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom(), serverTime: "2026-12-14T04:00:00.000Z" },
  });

  const receipt: MemoReceipt = {
    roomId: "ROOM1",
    round: 38,
    totalRounds: 38,
    playerCount: 2,
    cluster: "devnet",
    status: "sent",
    standingsHash: "a".repeat(64),
    memo: `chum/v1 room=ROOM1 standings=sha256:${"a".repeat(64)} round=38/38 players=2`,
    signature: "5".repeat(88),
    explorerUrl: `https://explorer.solana.com/tx/${"5".repeat(88)}?cluster=devnet`,
    feePayer: "FeePayer111",
    programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    sentAt: "2026-12-14T04:10:00.000Z",
    error: null,
  };

  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "memo_receipt",
      roomId: "ROOM1",
      receipt,
      serverTime: "2026-12-14T04:10:00.500Z",
    },
  });

  assert.equal(state.memoReceipt?.signature, receipt.signature);
  const events = state.events.filter((event) => event.id.startsWith("memo-receipt-"));
  assert.equal(events.length, 1);
  assert.equal(events[0]?.kind, "info");
  assert.match(events[0]!.text, /confirmed/i);

  // A final room_state re-broadcast must not erase the receipt.
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: { type: "room_state", room: makeRoom({ status: "finished" }), serverTime: "2026-12-14T04:10:01.000Z" },
  });
  assert.equal(state.memoReceipt?.status, "sent");
});

test("live_mark updates chart points when priced and shows warning without fake zero when stale", () => {
  const liveRoom = makeRoom({
    mode: "live",
    round: {
      round: 1,
      totalRounds: 12,
      roundEndsAt: "2026-12-14T04:01:30.000Z",
      nextCutRound: 6,
      progress: 0,
      scenarioTime: "2026-12-14T04:00:00.000Z",
      mark: {
        mint: "MintLive",
        priceUsd: null,
        scenarioTime: "2026-12-14T04:00:00.000Z",
        candleTimestamp: "2026-12-14T04:00:00.000Z",
        markAgeMs: 0,
        holding: false,
        baseLiquidityUsd: 0,
        liquidityUsd: 0,
        realizedVolatilityPct: null,
        volatilitySampleCount: 0,
        storm: {
          active: false,
          liquidityMultiplier: 1,
          triggerRound: null,
          endsAtRound: null,
          roundsRemaining: 0,
          triggeredByVolatilityPct: null,
          seed: "none",
        },
        twap: {
          available: false,
          reason: "warming_up",
          message: "Collecting live price observations: 1/3 in the 15s TWAP window.",
          windowMs: 15_000,
          sampleCount: 1,
          minSamples: 3,
          coverageMs: 0,
          newestSampleAt: null,
          newestSampleAgeMs: null,
          lastError: null,
        },
        source: "coingecko:live-twap",
      },
    },
  });

  let state = reduceRoomClientState(INITIAL_ROOM_CLIENT_STATE, {
    type: "server_message",
    message: makeWelcome(),
  });
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: { type: "room_state", room: liveRoom, serverTime: "2026-12-14T04:00:00.000Z" },
  });
  assert.equal(state.markHistory.length, 0, "warming_up mark must not plot a zero on the chart");

  const pricedMark: PublicPriceMark = {
    ...liveRoom.round!.mark,
    priceUsd: 1.25,
    scenarioTime: "2026-12-14T04:00:06.000Z",
    candleTimestamp: "2026-12-14T04:00:06.000Z",
    baseLiquidityUsd: 120_000,
    liquidityUsd: 120_000,
    twap: {
      available: true,
      reason: null,
      message: null,
      windowMs: 15_000,
      sampleCount: 3,
      minSamples: 3,
      coverageMs: 6_000,
      newestSampleAt: "2026-12-14T04:00:06.000Z",
      newestSampleAgeMs: 0,
      lastError: null,
    },
  };
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "live_mark",
      roomId: "ROOM1",
      round: 1,
      mark: pricedMark,
      serverTime: "2026-12-14T04:00:06.000Z",
    },
  });
  assert.equal(state.markHistory.length, 1);
  assert.equal(state.markHistory[0]?.priceUsd, 1.25);

  // Second live_mark within the same round adds a second chart point at the new timestamp.
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "live_mark",
      roomId: "ROOM1",
      round: 1,
      mark: { ...pricedMark, priceUsd: 1.3, scenarioTime: "2026-12-14T04:00:09.000Z" },
      serverTime: "2026-12-14T04:00:09.000Z",
    },
  });
  assert.equal(state.markHistory.length, 2);

  // Stale fallback does not plot a synthetic point and emits one feed warning.
  state = reduceRoomClientState(state, {
    type: "server_message",
    message: {
      type: "live_mark",
      roomId: "ROOM1",
      round: 1,
      mark: {
        ...pricedMark,
        priceUsd: null,
        liquidityUsd: 0,
        baseLiquidityUsd: 0,
        scenarioTime: "2026-12-14T04:00:25.000Z",
        twap: {
          available: false,
          reason: "stale",
          message: "The newest live price is 16.0s old (limit 12s), so no mark is published.",
          windowMs: 15_000,
          sampleCount: 3,
          minSamples: 3,
          coverageMs: 0,
          newestSampleAt: "2026-12-14T04:00:09.000Z",
          newestSampleAgeMs: 16_000,
          lastError: "Coingecko 429",
        },
      },
      serverTime: "2026-12-14T04:00:25.000Z",
    },
  });
  assert.equal(state.markHistory.length, 2);
  assert.equal(state.room?.round?.mark.priceUsd, null);
  assert.equal(state.events.filter((e) => e.id.startsWith("live-stale-")).length, 1);
});
