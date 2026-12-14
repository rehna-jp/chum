# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [x] Fill engine + unit tests
- [x] Basket builder + reject reasons
- [x] Game loop + cuts (server: rooms, round timer, hidden positions, core-driven cuts)
- [ ] Replay mode (2 scenarios) — server + bots done; web UI pending
- [ ] Post-game risk report
- [ ] Wallet sign-in
- [ ] Attribution in UI
- [ ] README (setup, .env.example, Coingecko section, Solana section, screenshots, 1 Dec statement)
- [ ] Demo video (3 min max)

## Should
- [ ] Live mode with polled prices
- [ ] Storms
- [ ] On-chain mint/freeze authority check
- [ ] Memo receipt on devnet

## Could
- [ ] Devnet vault payout
- [ ] WebSocket price streaming
- [ ] Tokenized stock room

## Log
(newest first)

### 2026-12-14 — WebSocket game server, shared protocol, headless bots (build order step 4 + 5)

Done:
- **`packages/protocol`** is the one wire contract, imported by the server now and the web client
  later. `messages.ts` types every client frame and every server frame; `parse.ts` validates
  untrusted input field by field (`parseClientMessageJson`, `decodeServerMessage`, display-name
  cleaning, 16 KB frame cap). `PRIVATE_SERVER_MESSAGE_TYPES` (`room_state`, `portfolio`,
  `order_ack`, `order_rejected`) marks the frames that must be built per socket. 9 tests.
- **`apps/server/src/room.ts`** is the room state machine and is free of timers, sockets and
  process state: `GameServer` calls `tick()`, then drains an outbox of
  `{ audience: "room" | "player" }` events and routes them. A full 38-round game therefore runs in
  milliseconds with a counter clock.
- **Hidden positions are structural, not a convention.** `snapshot()` returns `PublicRoomState`,
  which has no position fields; `you: PrivateSeat` is built only for the viewer; portfolio marks and
  fill receipts are queued to one player. A cut reveals only the players it eliminated;
  `cut.standings` is the full ranking (including them), `cut.revealed` is the eliminated only.
  `test/hidden.test.ts` asserts over a whole game that no broadcast mentions `positions`, `fills`,
  `cashUsd` or `portfolio`; `test/server.test.ts` repeats the check from two real clients.
- **Round timer + cuts.** Round 1 opens at the window's first close, round N uses tick N−1; each
  tick advances one round. Cuts are spaced evenly (`ceil((players − maxWinners) / cutCount)`), the
  final cut lands on the last round, and `minSurvivors = maxWinners`, so a game always ends with
  1–3 winners. A cut settles at the price players could trade at during that round
  (`playback.at(round − 1)`), never the next tick's price. With 5 s rounds at 480× a 24 h window is
  **38 rounds**; a faster tick means more rounds, not a shorter game.
- **Number provenance.** Fills are stamped with the historical scenario time
  (`source: "coingecko:replay"`), not the wall clock, so a receipt can be checked against the
  cached candles. Held marks across a real data gap keep `holding: true` and `markAgeMs`
  (PONKE: tick 10 holds the 02:33 close for 7 minutes). Replay liquidity is a snapshot and every
  room carries a disclosure saying so **and** that Replay is not a basket admission.
- **Eliminated books are frozen.** A spectator's equity stays at the mark that eliminated them;
  a test ticks past the cut and proves it does not move, while survivors stay marked live. The bot
  runner fails the run if any eliminated bot's final equity differs from its cut mark.
- **Server.** One process: WebSocket for the game, `GET /health` (rooms, connections, protocol
  version, scenario ids), `GET /` banner. Create/join/leave/start/set-name/place-order,
  host migration, lobby rooms dropped when empty, finished rooms kept for a grace period.
  Reconnect via `welcome.playerId` + `sessionToken` and `join_room.resume`; the stale socket is
  closed with code 4001, so one seat never has two writers. `ws` + `@types/ws` only (free).
- **Headless bots** (`npm run bots`): 4 strategies (momentum, dip, holder, trader) over the real
  protocol, deterministic per seed with a seeded personality (size aggression, entry window, dip
  trigger) so two bots on the same strategy no longer tie. Played both scenarios end to end:
  - PONKE crash, 6 bots: winners −21.5% / −23.5% / −24.5%, cuts at rounds 13, 25 and 38; every
    bot correctly finished down, with the big early buyer last.
  - USELESS pump, 6 bots: winners +65.6% / +52.5% / +27.6%, cuts at 13, 25 and 38.
  Slippage and fee cost per bot is printed; nothing looked implausible against the fill model.
- **Tests: 142 total, all passing** — 74 core + 35 data + 9 protocol + 24 server (room invariants,
  hidden-position guarantee, real-socket full game, resume, lobby list/leave). `npm run build`,
  `npm run typecheck` and `npm test` clean.
- Docs: new `docs/PROTOCOL.md` (message table, private-frame rule, reconnect, error codes, cut
  schedule); rewrote `apps/server/README.md` (flags, bot runner, module map, number guarantees);
  updated root `README.md` (status, commands, layout, server section, offline-Replay note) and
  `AGENTS.md` (layout, commands).
- Fixed while testing: a room smaller than `maxWinners` is clamped so it can still be won;
  `maxWinners` is public in `PublicRoomState`; `revealed` players carry the display name the room
  already shows; duplicate `room_list` waits in the socket tests now start from a message index.

Next: the web client (`apps/web`) against this protocol — lobby, trade ticket, hidden-position
board, cut reveal, then the post-game risk report.


### 2026-12-14 — Replay data + deterministic playback (build order step 5, data layer)

Done:
- Approved and fetched **two real Replay scenarios** from Coingecko pool minute OHLCV. Both files are
  committed under `data/replays/` with fetch time, endpoint, attribution, window, token metadata,
  computed stats and raw candles.
  - **Crash — PONKE** (`5z3EqY…WmrRC`, pool `5uTwG3…eQ6zE`), 2026-12-11 20:00 → 2026-12-12 20:00 UTC.
    1,169 candles (271 minutes had no swaps). Close −33.8%, peak-to-trough −39.4%.
  - **Pump — USELESS** (`Dz9mQ9…Mbonk`, pool `Q2sPHPd…odSp`), 2026-09-03 09:49 → 2026-09-04 09:49 UTC.
    1,438 candles (2 missing minutes). Close +87.6%, trough-to-peak +93.2%.
- `packages/data/scripts/build-replay.ts` + `npm run replay:build`: paginates with `before_timestamp`
  (oldest − 1) until the window start, de-dupes by timestamp, and refuses to write if there are fewer
  than 30 candles, the first/last candle is more than 3h from a window edge, the base mint is not the
  approved one, or the liquidity snapshot is missing. Writes `index.json` from every file present, so
  `--only` cannot drop the other scenario from the manifest.
- **Liquidity is labelled honestly.** Coingecko exposes only the current pool reserve, not the reserve
  during a September/December window. Each file stores `reserve_in_usd` with its own fetch timestamp
  and a note that it is a snapshot held constant during playback. Prices and volume are historical;
  liquidity is not.
- `packages/core/src/replay.ts`: pure `ReplayPlayback`. Tick N maps to
  `firstCandle + N × tickMs × speed`; `at(tick)`, `advance()`, `current()`, `reset()`, `seek(tick)` and
  `markAtTime(ms)` are deterministic — no clock, no RNG. Defaults are 5s per tick at 480× (40 minutes
  of market time per tick), so these 24h windows are 37 rounds / 38 marks.
- Price honesty in the playback: the served price is the close of the most recent candle at or before
  the scenario time. Nothing is interpolated. Across a real gap the previous close is held,
  `holding: true` and `markAgeMs` are returned, so the UI can say "last trade 4m ago".
- `validateReplaySeries` fails closed on unsorted/duplicate timestamps, non-finite or non-positive
  prices, `high < low`, negative volume, and bad candle width; `ReplayPlayback` rejects non-positive
  tick/speed.
- `packages/data/src/replay.ts`: `parseReplayScenario`, `loadReplayScenario(ById)`,
  `listReplayScenarios`, `loadReplayIndex`, `createReplayPlayback` and `computeReplayStats`. Validation
  checks schema version, source/endpoint/attribution, ISO window consistency, candle bounds and
  ordering, stats/candle agreement, and preserves `liquidity.usd: null` rather than defaulting to zero.
- `packages/data/scripts/play-replay.ts` + `npm run replay:play`: prints the accelerated marks (time,
  price, mark age, holding, progress) or the same as JSON. Useful for checking a scenario before the UI
  exists.
- 15 new tests (9 core playback, 6 data loader/committed-file checks). Suite is now **74 core + 35
  data = 109**, all passing. `npm run typecheck`, `npm run build`, `npm test` clean.
- Updated `README.md` (commands, Replay section, Coingecko cache section) and rewrote
  `data/replays/README.md` with the schema, file table and regeneration steps.

Notes:
- **PONKE would not pass the current basket filter**: Coingecko reports `mint_authority: "yes"` for it
  (freeze revoked, top-10 51.2%). Replay is a historical single-token scenario, not a basket
  admission, but the game loop must make that distinction explicit or the crash room would contradict
  the safety panel. USELESS reports mint/freeze authority `"no"` and top-10 39.0%.
- The approved PONKE window includes the aftermath of a +94.6% pump earlier on 11 December; that
  context is in the file, but the window starts after the top so the scenario is a crash.
- Gaps are real (no swaps), not missing requests. PONKE has 271 such minutes; playback holds the last
  close and reports staleness instead of inventing candles.
- Endpoint and parameters re-checked against the Docs MCP on 2026-12-14: `minute` supports
  `aggregate=1`, `limit` up to 1000, `before_timestamp` pagination, and empty intervals are skipped
  unless `include_empty_intervals=true`.

Next: wire `ReplayPlayback` into `apps/server` — room state, per-tick marks into `markPortfolio`, cuts,
then the web room UI. Decide how to present PONKE's active mint authority in the crash room.

### 2026-12-13 — Game logic: portfolios, exit marking, cuts (build order step 4, core half)

Done:
- `packages/core/src/portfolio.ts`: pure portfolio state and fills.
  `createPortfolio`, `applyFill`, `quoteExit`, `markPortfolio`, `indexMarks`, `isMarkPriceable`.
  Fills are priced by the existing `priceFill`, so there is one slippage model, not two. Applying a
  fill returns a new portfolio; the argument is never mutated. `PortfolioFill` records mint, released
  cost basis, realised PnL and cash after the trade so the risk report can be built from history.
- `applyFill` returns rejections instead of throwing: `INSUFFICIENT_CASH`, `INSUFFICIENT_POSITION`,
  `MISSING_MARK`, plus every fill-engine code (`POSITION_CAP`, `INSUFFICIENT_LIQUIDITY`, …). Rejected
  orders leave the portfolio untouched.
- Exit marking simulates selling the entire position in one go against current pool liquidity, after
  impact and fee. `quoteExit` is the same sell formula as the fill engine, with no position cap: a
  player already over the cap still has to be marked. A test cross-checks `quoteExit` against
  `priceFill` so the two can never drift apart.
- Unpriceable positions fail closed: no mark, no price, or no usable liquidity means exit value 0,
  `priceable: false`, a plain-language note, and the mint listed in `unpricedMints`. The position is
  never valued at a stale mid price.
- Portfolio marks carry cash, mid value (display only), exit value, equity = cash + exit value, PnL,
  liquidation slippage and fees, and liquidity share per position. Mark provenance (source,
  timestamp) rides along on every position.
- `packages/core/src/standings.ts`: `rankStandings`, `resolveCut`, `revealEliminated`,
  `determineWinners`. Ranking is on exit-value equity, so a big position in a thin pool loses to a
  smaller one in a deep pool. Ties: PnL, then equity, then join order, then player id — fixed and
  documented, with `sharedRank` so the UI can show a genuine tie rather than inventing a winner. A
  test cuts a tie at the boundary and asserts the same player survives every time.
- Cuts never remove the last player (`minSurvivors`, default 1) and clamp an over-large cut count
  instead of throwing. The game ends at 1–3 survivors, all of whom are winners. An empty room is over
  with no winner.
- `revealEliminated` returns the eliminated players worst-first with `exitOrder`, their positions
  marked to exit value, cash, liquidation cost and unpriced mints. Survivors are deliberately not
  included: they stay hidden until their own cut.
- `packages/core/src/rng.ts`: seeded mulberry32 `SeededRng` / `createRng` with `hashSeed` (FNV-1a),
  `next`, `nextUint32`, `nextFloat`, unbiased `nextInt`, `chance`, `pick`, non-mutating `shuffle`, and
  a loggable state snapshot. The sequence for seed `"chum"` is pinned in a test so stored replay seeds
  cannot change meaning by accident.
- 54 new unit tests (12 RNG, 23 portfolio/marking, 19 standings/cuts/reveal). Core is now 65 tests,
  whole suite 94. `npm test`, `npm run typecheck`, `npm run build` all clean.

Notes:
- Cash and units are compared with a 1e-9 tolerance so a player can spend the whole balance or close a
  position completely; a balance inside tolerance of zero is clamped to zero, never negative. A test
  proves a $1,000 buy of a $1,000 balance costs $1,000.000000000002 and is accepted, while a $0.001
  overspend is rejected.
- Round-tripping at an unchanged price always loses the round trip: the tests pin the $45.61 loss on
  a $1,000 buy/sell against a $100k pool, split between entry (20.00 + 3.06) and exit (19.61 + 2.94).
- `realised + unrealised PnL = equity − starting bankroll` is asserted after a multi-token,
  partially-sold sequence; it is the invariant the risk report will lean on.
- Core stays pure: no network, no clock, no storage. Timestamps are still caller-supplied.

Next: wire this into `apps/server` — room state, hidden positions, the tick loop that calls
`markPortfolio` → `rankStandings` → `resolveCut` → `revealEliminated`.

### 2026-12-13 — Basket builder + reject reasons (build order step 3)

Done:
- `packages/data/src/basket.ts`: pure `evaluateCandidate(candidate, config, { now })` plus
  `buildBasket({ client, config })`. `buildBasket` only discovers, de-dupes and prepares data; all
  rules live in the pure function so tests need no HTTP. `BasketDataClient` is a structural subset of
  `CoingeckoClient`, so tests pass a stub.
- Discovery from `trending_pools`, `megafilter` and `new_pools` (default order), merged by base mint.
  Deepest pool wins; sources are unioned. wSOL/USDC/USDT excluded as candidate mints. A failing
  source is reported and the run continues.
- Checks, each collected rather than stopping at the first: liquidity ≥ $50k, pool age ≥ 24h,
  mint and freeze authority revoked, top-10 concentration ≤ 60%, honeypot `yes`, optional community
  suspicious-report limit. Thresholds are all in `BasketConfig`/`DEFAULT_BASKET_CONFIG` and exposed
  as CLI flags.
- Fail closed: missing liquidity, unknown pool age, unknown authority and unavailable concentration
  are rejections, never silently zero. Honeypot `unknown` is a warning by default because Solana
  detection is unreliable (`--reject-unknown-honeypot` makes it strict).
- Holder concentration prefers `top_holders` with pool and burn addresses removed. If fewer than ten
  real holders remain, it falls back to token-info `top_10` with a `HOLDERS_PARTIAL` warning instead
  of understating the figure.
- `packages/data/scripts/build-basket.ts` + `npm run basket`: prints rules, source counts, every
  candidate pass/fail with reasons, the admitted basket, HTTP calls and attribution. `--format json`
  emits the full report for the server/tests.
- 19 fixture tests in `packages/data/test/basket.test.ts`, including an end-to-end `buildBasket` with
  a stubbed client (a 403 megafilter, a duplicate mint, and a 404 holder list). Suite is now 40 tests
  (11 core + 29 data).
- `packages/data/tsconfig.test.json` typechecks tests and scripts, wired into `npm run typecheck`.
- Verified endpoints against the Docs MCP on 2026-12-12/13: `trending_pools`, `/onchain/pools/megafilter`
  (HTTP 200 on this plan), and the token-info/top-holders fields.

Notes:
- The live run surfaced PONKE with `mint_authority: "yes"` in Coingecko's own data, so it is rejected
  on that basis. We show the source value rather than second-guess it.
- Megafilter is queried with only `networks=solana` and a sort, deliberately leaving the thresholds to
  the local checks so rejected tokens and their reasons remain visible.

Next: game loop in `apps/server` — rooms, hidden positions, exit-value marking and cuts, consuming
`buildBasket` output.

### 2026-12-12 — Fill engine + unit tests (build order step 2)

Done:
- `packages/core/src/fills.ts`: pure `priceFill(request)` implementing spec 6.2 —
  `R = liquidityUsd / 2`, buy `mid × (1 + s/R) × (1 + fee)`, sell `mid × (1 − s/(R + s)) × (1 − fee)`.
- Results are `{ ok: true, receipt }` or `{ ok: false, rejection }` so the UI shows why a trade was
  refused instead of throwing. Rejection codes: `POSITION_CAP`, `INSUFFICIENT_LIQUIDITY`,
  `INVALID_SIZE`, `INVALID_MID_PRICE`, `INVALID_FEE`, `INVALID_SIDE`.
- Receipt carries mid, price before fee, effective price, slippage % and USD, fee rate and USD,
  gross/total USD, units, liquidity used, `R`, position cap, liquidity share, source, timestamp.
  Slippage excludes the fee, so the two are never double counted; buy totals reconcile to
  `size + slippage + fee`, sell totals to `size − slippage − fee`.
- Config in `packages/core/config.ts`: `PROJECT_NAME` (single source), `DEFAULT_FEE_RATE = 0.003`,
  `MAX_POSITION_FRACTION_OF_LIQUIDITY = 0.05`, `DEFAULT_PRICE_SOURCE`.
- 5% cap is enforced on both sides; exactly at the cap is allowed, one cent over is rejected.
  At the cap on a buy the model gives 10% impact — the worst case a player can hit.
- 11 unit tests: buy, sell, configurable fee (0% and 1%), cap boundary and rejection, tiny trade,
  trade at the cap, zero/negative/NaN liquidity, invalid inputs, receipt reconciliation, source and
  timestamp, `maxTradeSizeUsd`. Total suite is now 21 tests (11 core + 10 data).

Notes:
- `sizeUsd` is notional at mid; `totalUsd` is the cash actually moved. Documented in the README so
  the receipt can never look like the mid price was the executed price.
- Timestamp is optional and defaults to now; tests inject a fixed value. No other impurity in core.

Next: basket builder in `packages/data` — liquidity and pool-age floors, mint/freeze authority,
top-10 concentration, and a visible reject reason per token.
