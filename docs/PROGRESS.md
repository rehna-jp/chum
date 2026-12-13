# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [x] Fill engine + unit tests
- [x] Basket builder + reject reasons
- [ ] Game loop + cuts
- [ ] Replay mode (2 scenarios)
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
