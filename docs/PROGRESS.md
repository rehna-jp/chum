# Progress

Deadline: confirm exact time on the Superteam Earn listing (about 16 Dec 2026). Record it here: ______

## Must
- [x] Coingecko client + cache
- [x] Fill engine + unit tests
- [x] Basket builder + reject reasons
- [x] Game loop + cuts (server: rooms, round timer, hidden positions, core-driven cuts)
- [x] Replay mode (2 scenarios) — data, playback, server, bots, and /play web room UI
- [x] Post-game risk report (core engine, private server delivery, and web report UI with assumptions)
- [x] Wallet sign-in (Phantom / Solflare on devnet, server-verified Ed25519 challenge)
- [x] Attribution in UI (basket, token view, chart, trade ticket, fill receipt, replay room, footer)
- [x] Deployment preparation (Vercel frontend + Railway/Render server, .env.example complete, no secrets committed)
- [ ] README (setup, .env.example, Coingecko section, Solana section, screenshots, 1 Dec statement)
- [ ] Demo video (3 min max)

## Should
- [x] Live mode with polled prices
- [x] Storms (realized-volatility liquidity contraction, seeded triggers, shown in the room UI)
- [x] On-chain mint/freeze authority check
- [x] Memo receipt on devnet

## Could
- [ ] Devnet vault payout
- [ ] WebSocket price streaming
- [ ] Tokenized stock room

## Log
(newest first)

### 2026-12-15 — Deployment switched to Render Blueprint (Railway abandoned)

- Railway deploys failed repeatedly (Root Directory kept pointing at `apps/server`, so the Docker
  context excluded `packages/*` and `tsc` was missing). Root `Dockerfile` + `railway.json` are still
  committed, but the live path is **Render** via the new root `render.yaml` Blueprint: Docker build
  from repo root, `HOST=0.0.0.0`, health check `/health`, free plan, `CHUM_MEMO_RECEIPTS=off`,
  `COINGECKO_API_KEY` prompted at setup (`sync: false`, never committed). Manual steps for the user:
  render.com → New + → Blueprint → connect repo → Apply → open `https://<service>.onrender.com/health`
  → set Vercel `NEXT_PUBLIC_WS_URL=wss://<service>.onrender.com` → verify a Replay room end to end.
  Note: Render free web services spin down after ~15 min idle (first hit after sleep is slow).

### 2026-12-15 — Deployment preparation: Vercel frontend + Railway/Render server

Prepared:
- **Frontend (Vercel)**: `apps/web` is a Next.js 16 app with `output: standalone` not configured (uses default serverless). Build command: `npm run build` (runs `npm run build` in each package workspace, then `next build`). Output directory: `.next`. Environment variables needed on Vercel: `NEXT_PUBLIC_WS_URL` (wss://your-server-host:8787). The `data/market` and `data/replays` folders are traced via `next.config.ts` `outputFileTracingIncludes`. `COINGECKO_API_KEY` must NOT be on Vercel (server-only).
- **Server (Railway/Render)**: Node 20+ service. Build: `npm run build` (compiles all packages + server). Start: `npm run start --workspace @chum/server` (runs `node dist/main.js`). Required env vars:
  - `PORT` (provided by platform, default 8787)
  - `HOST=0.0.0.0` (to bind publicly)
  - `COINGECKO_API_KEY` (Pro key, enables Live mode; optional for Replay-only)
  - `CHUM_MEMO_KEYPAIR` or `CHUM_MEMO_SECRET_KEY` (devnet keypair for memo receipts; optional)
  - `CHUM_MEMO_RPC_URL=https://api.devnet.solana.com` (optional override)
  - `CHUM_MEMO_RECEIPTS=on` (optional, default on if signer present)
  - `CHUM_AUTHORITY_RPC_URL` (mainnet RPC for authority checks; optional)
- **Data files**: The repo commits `data/market/latest.json` (basket snapshot) and `data/replays/*.json` (scenarios). No build-time data fetching required.
- **Verification**: Run `npm run build && npm run typecheck && npm test` locally first (223 tests pass). After deploy, visit Vercel URL, click "Play Arena", create a Replay room, join, start game — round timer advances, chart renders, trade ticket works, cuts fire, winner screen shows memo receipt link.

### 2026-12-15 — UI/UX audit: CoinGecko branding, mobile layout, cached data labeling, loading/empty states, rate-limit handling

Done:
- **CoinGecko branding (capital "G" per brand guidelines)**: Updated all user-facing copy across 7 files:
  - `LobbyView.tsx`: 5 instances (mode badges, error cards)
  - `RoomTradeTicket.tsx`: 1 instance (TWAP label)
  - `app/layout.tsx`: 1 instance (footer attribution)
  - `PriceChart.tsx`: 1 comment
  - `Attribution.tsx`: 1 comment
  - `BasketPanel.tsx`: 3 instances (live price strip, attribution)
  - `RoundCountdown.tsx`: 2 instances (storm info, live mode label)
- **Mobile-responsive styles** (`apps/web/src/app/globals.css`): Added `.table-wrapper` (horizontal scroll for candidate/portfolio tables), `.chart-container` (responsive chart sizing), `.btn-group` (stacked buttons on mobile), and `@media (max-width: 640px)` utilities for dense panels and modals.
- **Cached data labeling & attribution clarity**:
  - Replay scenarios (`scenarios.ts`): `buildDisclosure` includes fetch date, candle count, liquidity snapshot note ("Pool liquidity is a {date} reserve snapshot of ${amount}, held constant for the whole window. It is not the liquidity during the replay."), and single-token disclaimer.
  - Live mode (`live.ts`): `buildLiveDisclosure` reports poll interval, TWAP window/min-samples, minimum reserve in window, feed status (warming_up/stale/ok), and feed fetch timestamp.
  - Token detail page (`token/[mint]/page.tsx`): Live price strip shows "Live CoinGecko TWAP — {status} — min reserve in window ${amount} — fetched {time}".
  - Replay cards (`LobbyView.tsx`): Show "fetched {dateTime}" and full disclosure in lobby.
- **Loading & empty states verified**:
  - Home (`page.tsx`): "Loading basket…" + `LoadingTableRows` skeleton; empty basket shows "No tokens currently pass the security filters."
  - Token page: "Loading token…" skeleton; missing data shows "Data unavailable" with attribution.
  - Play page: "Loading scenarios…" / "Connect to server to load Replay scenarios" / "No replay scenarios available."
  - Lobby: "Loading scenarios from server…" / "Connect to the game server to load Replay scenarios."
  - Room chart: Replay loading spinner; live warm-up shows "Warming up…" / "TWAP needs {n} more samples" / "Feed stalled {age}s — prices are stale" with live status card.
  - Trade ticket: "Preview unavailable — TWAP warming up" / "TWAP stale — last sample {age}s ago" / "No live price feed available."
  - Round countdown: "Warming up…" / "TWAP needs {n} more samples" / "TWAP stale (last sample {age}s ago)".
  - Winner screen: Loading memo/report skeletons; no wallet shows "Connect wallet to claim memo receipt".
  - Portfolio/leaderboard/elimination modals: Skeleton rows while computing.
- **Rate-limit handling confirmed**:
  - `HttpTransport` (`packages/data/src/http.ts`): 150ms minimum interval between requests, `Retry-After` header parsing (seconds + HTTP-date), exponential backoff on 429/5xx (max 3 retries, max 10s delay), `fresh: true` bypasses cache, concurrent identical calls deduped.
  - `LivePriceFeed` (`packages/data/src/live.ts`): Exponential backoff up to 60s on failures, skips overlapping polls, stops when no live rooms active, notifies subscribers on completed polls.
- **Consistent copy**: "Paper bankroll" / "Paper equity" / "PnL" used everywhere; "Join room" / "Leave room" / "Start game" / "Buy" / "Sell" consistent; "CoinGecko" attribution in footer, basket, charts, trade ticket, replay cards, live disclosure.

Verification: `npm run typecheck` clean across 5 workspaces; `npm test` passes **223 tests** (104 core + 59 data + 10 protocol + 41 server + 9 web); `npm run build --workspace=@chum/web` compiles.

### 2026-12-15 — Live mode with polled Coingecko prices + short TWAP (spec 6.5, "Should" item)

Done:
- **Short TWAP (`packages/core/src/twap.ts`, `test/twap.test.ts`)**: pure `computeTwap` over a
  15s window (`DEFAULT_TWAP_WINDOW_MS = 15_000`, `DEFAULT_TWAP_MIN_SAMPLES = 3`) weighting each
  observation by the milliseconds it held and using the **minimum** pool reserve observed in the
  window for conservative slippage. Returns explicit `no_samples` / `warming_up` / `stale` states
  instead of fabricating or carrying forward stale prices. 13 unit tests.
- **Live price poller (`packages/data/src/live.ts`, `test/live.test.ts`)**: `LivePriceFeed` polls
  Coingecko's batched `GET /onchain/simple/networks/{network}/token_price/{addresses}` endpoint
  (with `includeTotalReserveInUsd: true`) every `pollMs` (default 3s, clamped `>= 1s`), caches
  responses for one poll interval, preserves cached fetch timestamps, spaces requests in
  `HttpTransport` (`Retry-After` on 429), skips overlapping/rate-limited polls, backs off
  exponentially up to 60s on failures, and notifies room subscribers via `subscribe()`. 12 tests.
- **Protocol (`packages/protocol/src/messages.ts`, `parse.ts`)**: expanded `RoomMode` to
  `"replay" | "live"` (keeping Replay default on `create_room`), added `PublicLiveMarket`,
  `PublicLiveFeedInfo`, `PublicTwapStatus`, `live_mark`, `live_status`, nullable
  `PublicPriceMark.priceUsd`, and `LIVE_UNAVAILABLE` error code.
- **Server & bots (`apps/server/src/live.ts`, `room.ts`, `server.ts`, `main.ts`, `bot.ts`, `scripts/run-bots.ts`)**:
  - `LiveMarketCatalog` loads safety-filtered admitted Solana tokens from `data/market/latest.json`
    without failing if the snapshot or `COINGECKO_API_KEY` is absent; `createLiveFeedFromEnv`
    reports an honest unavailable reason when no key is configured.
  - `Room` supports `mode: "live"` alongside `"replay"`, pushing `live_mark` + exit-marked
    `portfolio` updates on every completed poll, rejecting orders with `MISSING_MARK` when TWAP is
    warming up or stale, and marking open positions `priceable: false` (`unpricedMints`) instead of
    guessing when data is unavailable.
  - `GameServer` keeps Replay as the default, starts `LivePriceFeed` only while a Live room is open
    in lobby or running, stops polling when idle/closed, and broadcasts `live_status` on health
    changes. Added `--live-tick-ms`, `--live-rounds`, `--live-poll-ms`, `--twap-window-ms`,
    `--twap-min-samples` CLI flags and `--mode live` in `run-bots.ts`.
- **Web UI (`apps/web`)**:
  - `LobbyView.tsx`: keeps **Replay (Default)** selected by default with a Replay / Live mode
    switch, admitted token selector, poll/TWAP disclosure, and a clear unavailable/degraded error
    card with a 1-click **"Switch back to Replay (default)"** fallback.
  - `RoundCountdown.tsx`, `RoomChart.tsx`, `RoomTradeTicket.tsx`, `WinnerScreen.tsx`,
    `room-state.ts`, `useRoomSocket.ts`: render Live TWAP status/sample count, skip null marks on the
    SVG chart, pause orders with clear messaging when warming up or stale, and show CoinGecko
    attribution.
- **Verification**: `npm run typecheck` clean across all 5 workspaces; `npm test` passes
  **223 tests** (104 core + 59 data + 10 protocol + 41 server + 9 web); `npm run build --workspace=@chum/web`
  compiles `/`, `/play`, and `/token/[mint]`.

Notes:
- Replay remains the default everywhere (lobby UI, `create_room` without `mode`, and `npm run bots`).
- Live mode only uses real Coingecko `/onchain/simple/networks/{network}/token_price/{addresses}`
  responses; when Coingecko is unreachable, rate-limited, or missing `COINGECKO_API_KEY`, the
  server and UI surface the exact error and fall back cleanly to Replay.

### 2026-12-15 — On-chain authority check + devnet memo receipt (spec 6.7, two "Should" items)

Done:
- **Authority comparison (`packages/data/src/authority.ts`)**: pure `compareAuthority` /
  `overallAuthorityStatus` plus `parseMintAccount`, `fetchMintAuthority`, `parseAuthorityReport`,
  `loadAuthorityReport`. The on-chain `mintAuthority` / `freezeAuthority` are read with
  `getAccountInfo` (`jsonParsed`) against Solana **mainnet-beta**, because the basket mints are
  mainnet tokens. Coingecko `null` maps to `coingecko_unknown`, never to a match; an active flag is
  compared with authority presence to give `match` / `mismatch`. Every fetch is read-only.
- **Report script (`packages/data/scripts/check-authorities.ts`)**: `npm run authorities:check` reads
  `data/market/latest.json`, checks each basket mint, and writes `data/market/authorities.json` with
  the generated time, `network`, `rpcEndpoint`, the Coingecko snapshot time and a note. The report is
  committed so the web app needs no RPC call on page load.
- **Real result**: 12 mints checked, **8 matches, 0 mismatches, 4 Coingecko-unknown, 0 errors** —
  the unknown ones are tokens Coingecko does not report authority data for, so they stay visibly
  unknown rather than being assumed safe.
- **Basket UI (`apps/web`)**: `lib/types.ts` + `lib/data.ts` load and merge the committed report;
  `BasketPanel.tsx` adds a provenance strip (RPC host, check time, network) and a per-token badge —
  `on-chain ✓ match`, `✗ mismatch`, `CG unknown`, `unavailable`, `not checked` — with hover details
  for both authorities. `app/page.tsx` passes the new props.
- **Receipt core (`packages/core/src/receipt.ts`)**: `canonicalStandingsPayload` (every seated
  player, survivors first then eliminated by latest elimination, fixed 6-decimal amounts, display
  names excluded) and `buildMemoText`. Tests in `packages/core/test/receipt.test.ts` prove the
  payload is order-stable and that the memo fits the 566-byte limit.
- **Server (`apps/server/src/receipt.ts`)**: `buildStandingsDigest` (sha256 with `node:crypto`),
  `unavailableMemoReceipt`, `resolveMemoSigner` and `createMemoReceiptWriter`. Signer order is
  `CHUM_MEMO_SECRET_KEY` → `CHUM_MEMO_KEYPAIR` → `~/.config/solana/id.json`; RPC is
  `CHUM_MEMO_RPC_URL` (default devnet) and `CHUM_MEMO_RECEIPTS=off` disables it. Writes are
  serialized, the balance is checked first, and a zero balance, bad key or RPC rejection returns
  `unavailable`/`failed` with the reason and **no signature**. `packages/protocol` now carries
  `MemoReceipt`, `MEMO_PROGRAM_ID` and `devnetExplorerTxUrl`.
- **Room / server wiring**: `room.ts` exposes `finalResults` covering the full final placement;
  `GameServer` takes a `receiptWriter` option, issues `#issueMemoReceipt` as a separate
  `memo_receipt` message after the `game_over` broadcast (so finishing never waits on the RPC),
  exposes `memoReceipts` in `/health`, and cleans up with the room. `main.ts` loads `.env` and prints
  the receipt status at startup.
- **Winner screen**: `WinnerScreen.tsx` renders the memo, hash, program, fee payer, signature and an
  explorer link, with explicit pending / failed / unavailable states. `lib/room-state.ts` stores the
  receipt and appends a feed event idempotently.
- **Verified real write**: the server wrote a real devnet memo transaction during the build —
  `3yw9LBuZin9cQiFTvoLEJ91iKj3YaUDi4mbMyTniCCzbs5SJD3uJqtwEm6MeBPfyokpWn7hogrKQtYr8nTGF2LNu`
  (room `VERIFY01`, standings hash `b741f5ff…`, one `spl-memo` instruction) — and the signature was
  checked on devnet before committing anything.
- **Tests**: `authority.test.ts` (comparison semantics, parsed mint accounts, report loading),
  `receipt.test.ts` in core and server (canonical ordering, hash stability, disabled writer, zero
  balance, injected submit, failed RPC), a room `finalResults` test, a server socket test for
  `memo_receipt` after `game_over`, and a web reducer test for the receipt state.
- **Verification**: `npm test` passes **193 tests** (91 core + 47 data + 10 protocol + 37 server +
  8 web); `npm run typecheck` clean across all 5 workspaces; `npm run build` clean; `next build`
  compiles `/`, `/play`, `/token/[mint]`; SSR smoke check confirmed the authority strip and badges
  render on `/`.
- **Docs**: `README.md` gained the `authorities:check` command, the authority cross-check bullet in
  "How Coingecko API is used", and a rewritten "How Solana is used" covering both checks, the memo
  format, signer resolution and the devnet-only caveat. `.env.example` documents every new variable
  with placeholders only.

Notes:
- Both networks are used deliberately: authorities are read from mainnet-beta (the tokens live
  there), the memo is written to devnet. Neither touches real funds.
- The receipt hash exists even when the write fails, so the standings can still be audited against
  the memo text; only the signature is absent.

### 2026-12-15 — Volatility storms (spec 6.4, end to end)

Done:
- **Core (`packages/core/src/storms.ts`, `index.ts`)**: pure `computeRealizedVolatility`
  (trailing Coingecko OHLCV log returns, returns `null` until enough samples exist so early rounds
  never invent volatility), `computeStormIntensity` mapping volatility to a liquidity multiplier
  clamped to `[0.25, 0.70]`, `buildStormSchedule` (seeded, cooldown-spaced windows so triggers are
  reproducible) and `evaluateStormRound` (per-round active/multiplier/rounds-remaining state).
  Storms only scale effective pool liquidity down — they never change the traded price.
- **Protocol (`packages/protocol/src/messages.ts`)**: `PublicPriceMark` now carries
  `baseLiquidityUsd`, effective `liquidityUsd`, `realizedVolatilityPct`, `volatilitySampleCount`
  and the seeded `storm` state; `PublicRoomState` exposes `stormSeed` and only the
  `stormsTriggered` windows that have already fired (future storms stay hidden).
- **Server (`apps/server/src/room.ts`)**: builds the storm schedule per room (seed
  `${roomId}:${scenarioId}`, default on), applies the multiplier to every mark/tick, records each
  survivor mark into `markHistory` for the risk report, and emits volatility + storm state on
  `round_started` / `room_state`.
- **Web UI (`apps/web`)**:
  - `lib/room-state.ts` keeps `baseLiquidityUsd`, effective `liquidityUsd`,
    `realizedVolatilityPct`, `volatilitySampleCount` and `storm` on every `RoomMarkPoint`, and
    appends a single `warn` feed entry per seeded storm (`storm-<triggerRound>`, idempotent across
    `room_state` re-broadcasts).
  - `RoundCountdown.tsx` shows a **Volatility storm** badge (multiplier + rounds left), an
    effective-vs-base liquidity figure, the live 24h realized volatility with its sample count, and
    a callout naming the exact volatility that triggered the storm, with "the traded price is
    historical and unchanged".
  - `RoomChart.tsx` shades storm rounds as red bands, adds `vol <x>%` to the hovered mark, and a
    storm badge with the trigger volatility.
  - `RoomTradeTicket.tsx` warns that effective liquidity is storm-reduced (so slippage is
    elevated), labels the pool-liquidity row with the multiplier, and states prices are unchanged.
- **Tests**: `packages/core/test/storms.test.ts` covers volatility `null`-until-warm, gap
  normalization, monotonic intensity, deterministic seeded scheduling across seeds, the multiplier
  clamp, disabled schedules reporting volatility while staying calm, and prices staying equal to the
  raw candle close. `apps/server/test/room.test.ts` proves storm-reduced liquidity raises slippage,
  future storms are never leaked, liquidity recovers, and every price equals the historical close.
  `apps/web/test/room-state.test.ts` adds a reducer test for storm mark fields and the one-time
  storm feed event.
- **Verification**: `npm test` passes **171 tests** (85 core + 40 data + 10 protocol + 29 server +
  7 web); `npm run typecheck` clean across all 5 workspaces; `next build` compiles `/`, `/play`,
  `/token/[mint]`.

Notes:
- Storms are grounded entirely in Coingecko OHLCV: the volatility figure is the sample std dev of
  gap-normalized log returns over the trailing 30 one-minute candles, scaled to 24h. Nothing about
  the price series is synthesized; only the effective liquidity multiplier changes.
- Scheduled storms are deterministic from `${roomId}:${scenarioId}`, so a replay can be re-run and
  audited against the same trigger rounds.

### 2026-12-14 — Post-game risk report (spec 6.6)

Done:
- **Core risk report (`packages/core/src/risk-report.ts`, `index.ts`)**:
  added pure `buildRiskReport` computing all spec 6.6 metrics per player with explicit `assumption`
  text attached beside every figure:
  - **Total slippage cost** (`executedSlippageUsd` across fills + `liquidationSlippageUsd` on open
    positions, in USD and % of starting bankroll, with swap fees itemized separately).
  - **Largest concentration & token liquidity** (peak share of exit-valued portfolio equity across
    round marks and post-fill states so closed positions still report peak exposure, plus pool
    `liquidityUsd` and `open_at_end` / `peak_during_game` / `none` basis).
  - **Liquidity-adjusted exposure** (per-position peak and final pool share `midValueUsd / liquidityUsd`,
    final exit slippage, and `open` / `closed` / `unpriceable` status).
  - **Best and worst decision** (every `realized_sell` fill by `realizedPnlUsd` and every remaining
    `marked_position` by `unrealizedPnlUsd`, reconciling `totalRealizedPnlUsd + totalMarkedPnlUsd`
    to total PnL).
  - **One plain-language takeaway** grounded in the player's actual slippage, pool share,
    concentration, and outcome.
  - Added 6 unit tests in `packages/core/test/risk-report.test.ts` (core suite now 80 tests).
- **Protocol & server (`packages/protocol/src/messages.ts`, `parse.ts`, `apps/server/src/room.ts`)**:
  added private `risk_report` message to `PRIVATE_SERVER_MESSAGE_TYPES` and optional `riskReport` on
  `PrivateSeat`. `Room` records `markHistory` while active, builds each player's `RiskReport` from
  their frozen cut mark (when eliminated/forfeited) or final round mark (when surviving/winning),
  and sends `risk_report` privately at game end. Updated `hidden.test.ts`, `room.test.ts`,
  `server.test.ts`, and `parse.test.ts` to verify private routing and frozen-mark parity.
- **Web UI (`apps/web/src/components/room/RiskReportPanel.tsx`, `WinnerScreen.tsx`, `PlayArena.tsx`, `room-state.ts`)**:
  wired `risk_report` and `room_state.you.riskReport` into the room state reducer (1 new test in
  `apps/web/test/room-state.test.ts`) and rendered the post-game risk report on `WinnerScreen` with
  the takeaway callout, CoinGecko attribution, and every assumption displayed beside its number.
- **Verification**: all 5 workspaces typechecked cleanly (`tsc --noEmit`); **164 tests** pass
  (80 core + 40 data + 10 protocol + 28 server + 6 web); `next build --webpack apps/web` compiled
  `/`, `/play`, and `/token/[mint]`.

Next: README + demo video, then Should-tier items (storms, on-chain mint/freeze check, devnet memo receipt).

### 2026-12-14 — Solana wallet sign-in (Phantom / Solflare, devnet only)

Done:
- **Protocol challenge (`packages/protocol/src/wallet-auth.ts`, `messages.ts`, `parse.ts`)**:
  added `SOLANA_CLUSTER = "devnet"`, canonical `formatWalletAuthMessage`, `welcome.authNonce` +
  `welcome.solanaCluster`, `auth_wallet` (`wallet`, `signature`, `issuedAt`), `clear_wallet`,
  `wallet_authed` (private per-socket), and optional `wallet` on `PublicPlayer` and `PrivateSeat`.
  Added validation + unit tests in `packages/protocol/test/parse.test.ts`.
- **Server verification (`apps/server/src/wallet-auth.ts`, `server.ts`, `room.ts`)**:
  installed `@solana/web3.js` and `tweetnacl` in `@chum/server`. `verifyWalletAuthSignature` parses the
  base58 `PublicKey`, enforces a 10-minute timestamp skew window, reconstructs the canonical devnet
  challenge with the connection's single-use `authNonce` + `playerId`, and verifies the Ed25519
  detached signature (`nacl.sign.detached.verify`). Successful verification binds `walletAddress` to
  the session and seat (including across `join_room.resume`) and rotates `authNonce` so replays fail.
  No private keys ever exist on the server. 3 new unit & WebSocket integration tests in
  `apps/server/test/wallet-auth.test.ts`.
- **Web wallet adapter (`apps/web/src/components/SolanaWalletProvider.tsx`, `WalletButton.tsx`, `WalletAuthCard.tsx`)**:
  installed `@solana/wallet-adapter-base`, `@solana/wallet-adapter-react`,
  `@solana/wallet-adapter-phantom`, `@solana/wallet-adapter-solflare`, and `@solana/web3.js` in `@chum/web`.
  Wrapped the app in devnet-only `ConnectionProvider` + `WalletProvider`, added a header `Devnet` wallet
  picker modal (Phantom, Solflare), and added `WalletAuthCard` in `/play` (room browser & waiting
  lobby) so players sign the server challenge off-chain and see verified devnet wallet badges in the
  lobby roster, leaderboard, and winner podium.
- **Verification**: `npm run typecheck` clean across all 5 workspaces; `npm test` passes **156 tests**
  (74 core + 40 data + 10 protocol + 27 server + 5 web); `next build --webpack apps/web` compiled
  `/`, `/play`, and `/token/[mint]`; SSR smoke check on `/` and `/play` returned HTTP 200.

Next: post-game risk report (spec 6.6).

### 2026-12-14 — Multiplayer Replay room UI over WebSocket (`/play`)

Done:
- **WebSocket client & reducer (`apps/web/src/lib/room-state.ts`, `useRoomSocket.ts`)**:
  connects to `apps/server` (`NEXT_PUBLIC_WS_URL`, default `ws://127.0.0.1:8787`), decodes frames with
  `decodeServerMessage` from `@chum/protocol`, syncs server clock offset for countdown accuracy,
  records per-round `markHistory`, tracks `fills` / `lastReceipt`, `cutHistory`, `activeReveal`, and
  persists `{ roomId, playerId, sessionToken }` in `sessionStorage` so refreshing/reconnecting resumes
  the player's seat cleanly.
- **Lobby & Waiting room (`apps/web/src/components/room/LobbyView.tsx`)**:
  create rooms for either Replay scenario (`PONKE` crash or `USELESS` pump) with display name and max
  players, join by room code or from the auto-refreshing active rooms list, edit display name (`set_name`),
  inspect room rules & scenario disclosure, and start the game as host (`start_game`). Shows an honest
  offline prompt when the server is unreachable.
- **Live round, countdown & chart (`RoundCountdown.tsx`, `RoomChart.tsx`, `RoomTradeTicket.tsx`)**:
  countdown timer synced to `roundEndsAt` with final-1.5s and cut-round highlights, 24h Replay progress
  bar, gap-held indicator when `mark.holding` is true, SVG chart of observed round marks with cut lines
  and fill markers, and live paper trade ticket using `priceFill` from `@chum/core` for pre-confirm
  fill preview before sending `place_order` and displaying server-confirmed `order_ack` receipts.
- **Own portfolio (`PortfolioPanel.tsx`)**:
  side-by-side **Mid value (display only)** vs **Exit value (ranked)** showing exact liquidation cost
  (slippage + fees), cash balance, unrealized PnL, pool liquidity share, and frozen-book status when cut.
- **Hidden-position leaderboard & Elimination reveal (`LeaderboardPanel.tsx`, `EliminationRevealModal.tsx`)**:
  survivors' positions remain hidden (`Positions hidden until cut`) while ranked standings update at each
  cut; each `cut` with eliminated players opens a staggered animated reveal showing eliminated players
  worst-first (`exitOrder`), their frozen equity, liquidation cost, and unsealed positions, plus an
  expandable archive in the leaderboard.
- **Winner screen (`WinnerScreen.tsx`)**:
  1–3 winner podium ranked on exit value, personal outcome & total slippage/fees paid, surviving standings,
  eliminated players with expandable revealed books, scenario recap, and CoinGecko attribution.
- **Navigation & tests**: added `Play room` in `SiteHeader.tsx`, hero/replay CTAs on `/` and `/token/[mint]`,
  wired `@chum/protocol` in `apps/web/package.json` and `next.config.ts`, added keyframe reveal animations
  in `globals.css`, and added 4 state-reducer unit tests in `apps/web/test/room-state.test.ts`.
- **Verification**: `npm run typecheck` clean across all 5 workspaces; `npm test` passes **151 tests**
  (74 core + 40 data + 9 protocol + 24 server + 4 web); `next build --webpack apps/web` compiled `/`,
  `/play`, and `/token/[mint]`; SSR smoke check on `/play` returned HTTP 200 with attribution.

Next: post-game risk report (spec 6.6) and Solana wallet sign-in (spec 6.7).

### 2026-12-14 — Web screens: basket panel, token chart, trade ticket & fill receipt

Done:
- **Market snapshot (`packages/data/src/market.ts`, `scripts/build-market.ts`, `data/market/latest.json`)**:
  committed snapshot of real CoinGecko data (`12` candidates: `8` admitted, `4` rejected, `targetMet: true`,
  plus token prices and hourly pool OHLCV candles) so `apps/web` renders real numbers offline without
  exposing the Pro key to the browser. `parseMarketSnapshot` / `validateCandles` fail closed on missing
  attribution or malformed candles (5 tests in `packages/data/test/market.test.ts`).
- **Home & Basket panel (`apps/web/src/app/page.tsx`, `src/components/BasketPanel.tsx`)**:
  shows snapshot counts, active filter rules, filterable candidate table (`All`, `Admitted`, `Rejected`),
  `PASS` / `FAIL` badges, liquidity, pool age, top-10 holder concentration, mint/freeze/honeypot status,
  and every rejection reason (with actual vs limit) and warning, plus links to both cached Replay scenarios
  and the method/assumptions section.
- **Token view & Price chart (`apps/web/src/app/token/[mint]/page.tsx`, `src/components/PriceChart.tsx`)**:
  works for both market snapshot candidates and Replay scenarios (`PONKE`, `USELESS`). Renders an interactive
  SVG close-price + volume chart with hover inspection, honest error fallback when candles are missing,
  security/scenario facts, failure/warning breakdowns, disclosures, and fetch timestamps.
- **Trade ticket & Fill receipt (`apps/web/src/components/TradeTicket.tsx`)**:
  live preview powered by `priceFill` from `@chum/core` **before** confirming — shows mid price,
  effective price, slippage (% and USD), fee (0.30% and USD), pool liquidity used, 5% position cap, units,
  total USD, liquidity share, and player-facing rejections (e.g. `POSITION_CAP` or missing mark/liquidity).
  Confirming displays a full paper fill receipt with provenance and timestamp.
- **CoinGecko attribution (`apps/web/src/components/Attribution.tsx`, `SiteFooter.tsx`)**:
  `Data provided by CoinGecko` (`COINGECKO_ATTRIBUTION` from `@chum/core`) shown on the home snapshot,
  basket panel, method panel, token chart, token/scenario facts, trade ticket, fill receipt, and footer.
- **Fixes & wiring**: fixed `noUncheckedIndexedAccess` tuple check in `packages/data/src/market.ts`,
  replaced `new URL("../../../", import.meta.url)` in `packages/data/src/env.ts` and `client.ts` so Next
  bundling resolves cleanly, moved `@chum/data` to `serverExternalPackages` in `apps/web/next.config.ts`,
  added missing `Link` import in `BasketPanel.tsx`, aligned `ScenarioView.changePct` and nullable
  `isHoneypot` types across `types.ts`/`data.ts`/`format.ts`, fixed Tailwind v4 `.btn` `@apply` in
  `globals.css`, and wired root `npm run dev` to start `@chum/web`.
- **Verification**: `npm run typecheck` clean across all 5 workspaces; `npm test` passes **147 tests**
  (74 core + 40 data + 9 protocol + 24 server); `next build --webpack apps/web` succeeds; SSR smoke test
  checked `/`, admitted token, rejected token, replay token (all HTTP 200 with attribution) and unknown mint (404).

Next: wire the multiplayer Replay room UI (lobby, round timer, live room trade execution, hidden-position
board, cut reveal) against `apps/server` and `packages/protocol`, then the post-game risk report.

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
