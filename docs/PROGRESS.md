# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [x] Fill engine + unit tests
- [x] Basket builder + reject reasons
- [ ] Game loop + cuts
- [ ] Replay mode (2 scenarios) — cached data + playback core done; room/UI integration pending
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
