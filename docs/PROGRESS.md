# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [ ] Fill engine + unit tests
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

### 2026-12-12 — Repo scaffold + Coingecko data layer (build order step 1)

Done:
- TypeScript monorepo scaffold: npm workspaces, `packages/core`, `packages/data`, placeholder
  `apps/web`, `apps/server`, `data/replays`. `.gitignore` covers `.env`, `.cache/`, build output.
  `.env.example` has placeholders only; the real key stays in `.env` and is never printed.
- Endpoints and response fields verified on the live Coingecko Docs MCP
  (`https://docs.coingecko.com/mcp`, OpenAPI `pro-api.json`) — not from memory:
  - `GET /onchain/networks/{network}/new_pools`
  - `GET /onchain/networks/{network}/tokens/{address}/info` (has `mint_authority`,
    `freeze_authority`, `is_honeypot`, `holders.distribution_percentage.top_10`)
  - `GET /onchain/networks/{network}/tokens/{address}/top_holders` (`holders`, `percentage`, `value`)
  - `GET /onchain/networks/{network}/tokens/{token_address}/pools` (`reserve_in_usd`, `volume_usd`)
  - `GET /onchain/simple/networks/{network}/token_price/{addresses}`
  - `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}`
    (`ohlcv_list` = `[timestamp, open, high, low, close, volume]`, newest first)
- `packages/data`: typed client, `{ data, provenance }` on every call, memory + disk cache with
  per-endpoint TTLs, in-flight request collapse, 150 ms request spacing (500 RPM plan), and
  `429`/`5xx` retries honouring `Retry-After`. Normalizers convert Coingecko's numeric strings to
  `number | null` — never to zero.
- `npm run fetch:token` smoke test: ping, plan/usage, new pools, token info, top holders, top pools,
  price, minute OHLCV, with a consistency check on candles and a GeckoTerminal link for manual
  verification. Verified against Bonk: revoked mint/freeze authority, 1,015,297 holders, top 10 =
  40.39%, $193.5k pool, 60 minute candles.
- 10 unit tests: retry/`Retry-After`, bounded retries, no retry on 4xx, cache hit + provenance,
  `fresh` bypass, request collapse, normalization and OHLCV validation.

Notes:
- Brand-new Solana pools often return `404` from `top_holders` (not indexed yet). The smoke test
  reports that instead of inventing concentration; the basket filter must treat it as a reject.
- Smoke test defaults to Bonk for a stable hand-check run; `--discover` uses the newest pool.
- `npm run lint` is an alias for typecheck until a linter is added.

Next: fill engine in `packages/core` (slippage, fees, 5% position cap) with unit tests.
