# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [x] Fill engine + unit tests
- [ ] Basket builder + reject reasons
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
