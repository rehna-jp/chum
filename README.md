# Chum

Paper-trading battle royale on long-tail Solana tokens. **Don't be the chum.**

Built for the Coingecko Long Tail hackathon, **Trading & Financial Markets** track. Every price,
fill and result comes from real Coingecko data. All money is paper.

> Status: build order steps 1–6 (Coingecko client, fill engine, basket filter, WebSocket game
> server + bots, basket/token/trade-ticket screens, multiplayer `/play` Replay room UI, devnet
> Solana wallet sign-in, post-game risk report and volatility storms) are done. README polish and
> the demo video remain (see `docs/PROGRESS.md`).

## Setup

Requires Node 20.12+.

```bash
npm install
cp .env.example .env     # then paste your Coingecko Pro key
npm run fetch:token      # one real Solana token, end to end
```

`.env` is gitignored. The key is read server-side only, sent as the `x-cg-pro-api-key` header, and
never printed or included in logs, URLs or error messages.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install all workspace dependencies |
| `npm run fetch:token` | Coingecko smoke test against one real Solana token |
| `npm run basket` | Build a basket from live data; prints every candidate and why it failed |
| `npm run replay:build` | Fetch the two approved Replay windows from Coingecko and cache them in `data/replays/` |
| `npm run replay:play` | Print a cached scenario tick by tick at accelerated speed |
| `npm run market:snapshot` | Build `data/market/latest.json` (basket report + prices + hourly candles) for `apps/web` |
| `npm run authorities:check` | Read mint/freeze authority from each basket mint on Solana RPC and write `data/market/authorities.json` |
| `npm run dev:server` | Build the packages, then run the WebSocket game server |
| `npm run bots` | Play a full game headlessly against a running server |
| `npm test` | Unit tests: fill engine, portfolio/cuts, RNG, basket checks, market snapshot, Replay playback, protocol validation, room invariants, real-socket game |
| `npm run typecheck` | Build, then TypeScript across all workspaces |
| `npm run build` | Compile `packages/core`, `packages/data`, `packages/protocol`, `apps/server` |
| `npm run dev` | Build `@chum/core` and `@chum/data`, then start the Next.js web app |

Useful flags for the smoke test:

```bash
npm run fetch:token -- --mint <solana-mint>     # inspect any token
npm run fetch:token -- --discover               # pick the newest, most liquid pool
npm run fetch:token -- --pool <pool-address>    # force a pool for OHLCV
npm run fetch:token -- --json                   # machine-readable dump (alias: --format json)
npm run fetch:token -- --fresh                  # bypass the cache
```

Useful flags for the basket builder:

```bash
npm run basket -- --limit 12                    # evaluate more candidates
npm run basket -- --min-liquidity 25000         # loosen the liquidity floor
npm run basket -- --min-age-hours 12            # loosen the pool-age floor
npm run basket -- --max-top10 70                # loosen holder concentration
npm run basket -- --source trending             # just one discovery source
npm run basket -- --no-holder-list              # use Coingecko's top-10 figure only
npm run basket -- --reject-unknown-honeypot     # strict: reject unknown honeypot status
npm run basket -- --format json                 # full report as JSON
```

Useful flags for Replay:

```bash
npm run replay:build -- --only ponke-crash-2026-12-11   # one scenario
npm run replay:build -- --fresh                         # bypass the HTTP cache
npm run replay:play -- --id useless-pump-2026-09-03     # default 5s tick / 480×
npm run replay:play -- --id ponke-crash-2026-12-11 --speed 960 --tick-ms 3000
npm run replay:play -- --id ponke-crash-2026-12-11 --json
```

Server and bots:

```bash
npm run dev:server                                      # ws://127.0.0.1:8787, GET /health
npm run dev:server -- --port 8791 --tick-ms 300 --speed 6000
npm run bots                                            # 8 headless players, crash scenario
npm run bots -- --players 6 --scenario useless-pump-2026-09-03 --verbose
```

## Layout

```
apps/web/        Next.js frontend: basket panel, token chart, trade ticket & fill receipt
apps/server/     WebSocket game server: rooms, tick loop, fills, cuts, headless bots
packages/core/   project constants, fill engine, marking, standings, Replay playback (pure)
packages/data/   Coingecko client, cache, normalizers, basket builder, market snapshot, Replay loader, scripts
packages/protocol/  shared wire types + runtime validation (client <-> server)
data/market/     committed live market snapshot JSON for the web UI
data/replays/    cached Replay scenarios: 2 real windows, JSON
docs/            SPEC, PROTOCOL, PROGRESS, screenshots
```

## How Coingecko API is used

Base URL `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`, Solana network id
`solana`. Endpoint paths and response fields below were verified on **2026-12-12** against the
Coingecko Docs MCP OpenAPI spec (`pro-api.json`) — not from memory.

| Need | Endpoint | Fields we read |
| --- | --- | --- |
| Find candidate tokens | `GET /onchain/networks/{network}/new_pools` | `address`, `base_token_price_usd`, `pool_created_at`, `reserve_in_usd`, `volume_usd`, `relationships.base_token/dex` |
| More candidates | `GET /onchain/networks/{network}/trending_pools` | same pool shape, ordered by 24h trending |
| Screened candidates | `GET /onchain/pools/megafilter` | same pool shape; server-side filters available but local checks do the rejecting |
| Security flags | `GET /onchain/networks/{network}/tokens/{address}/info` | `mint_authority`, `freeze_authority`, `is_honeypot`, `holders.count`, `holders.distribution_percentage.top_10`, `gt_score` |
| Holder concentration | `GET /onchain/networks/{network}/tokens/{address}/top_holders` | `holders[].address`, `percentage`, `value` |
| Liquidity and pool choice | `GET /onchain/networks/{network}/tokens/{token_address}/pools` | `address`, `reserve_in_usd`, `volume_usd.h24`, `pool_created_at`, `relationships.dex` |
| Live price marks | `GET /onchain/simple/networks/{network}/token_price/{addresses}` | `token_prices[mint]`, `market_cap_usd`, `h24_volume_usd`, `h24_price_change_percentage`, `total_reserve_in_usd` |
| Historical candles | `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}` | `ohlcv_list` rows of `[timestamp, open, high, low, close, volume]` |

How the data layer behaves:

- **Nothing is invented.** Coingecko sends numbers as strings. `packages/data` normalizes them to
  `number | null`; missing or unparseable values stay `null` and the UI must show
  "unavailable" instead of a zero.
- **Provenance on every call.** Each client method returns `{ data, provenance }`, where provenance
  carries the endpoint, the request URL, the original fetch time and whether the value came from
  cache. Cached data can therefore be labelled with its fetch date, as required.
- **Replay cache.** The two Replay windows are fetched once with
  `GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/minute` (aggregate 1, currency usd),
  paginated with `before_timestamp` to avoid a repeated candle, and committed under `data/replays/`
  with the fetch time, endpoint and attribution. Playback reads only that file. Pool liquidity is a
  current `reserve_in_usd` snapshot and is labelled as one — Coingecko does not serve historical
  reserves. The Replay game server therefore makes **no Coingecko call at runtime**: a room is
  reproducible offline from the committed candles, and the API key never leaves the data scripts.
- **Cache.** In-memory plus one JSON file per key under `.cache/coingecko` (gitignored). TTLs are
  per endpoint (prices 15 s, pools 60 s, token info and holders 5 min, networks 24 h). Identical
  concurrent requests are collapsed into one HTTP call.
- **Rate limits.** Requests are spaced 150 ms apart (500 RPM on the Analyst plan). `429` and `5xx`
  are retried with `Retry-After` when present, otherwise exponential backoff with jitter, capped at
  3 retries. `401/403/404` fail fast with the Coingecko `error_code` in the message.
- **Market snapshot.** `npm run market:snapshot` builds `data/market/latest.json` from the basket
  report, `/onchain/simple/networks/{network}/token_price/{addresses}`, and hourly pool OHLCV.
  `apps/web` reads that validated snapshot server-side, so the Pro key never reaches the browser and
  every number keeps its fetch timestamp.
- **Live mode (optional, Replay stays default).** When `COINGECKO_API_KEY` is configured on the
  server and a Live room is open, `LivePriceFeed` polls
  `/onchain/simple/networks/{network}/token_price/{addresses}` in one batched call every 3s with
  1-interval TTL caching, request spacing, and exponential backoff on failures. Marks use a short
  15s TWAP (minimum 3 samples) and the minimum pool reserve observed in the window to resist
  thin-pool spikes; if data is warming up, missing, rate-limited, or stale, the mark becomes
  unavailable with a clear error state instead of carrying forward a stale price.
- **Authority cross-check.** Coingecko Token Info is the *expected* authority state; Solana RPC is
  the *observed* state. `npm run authorities:check` reads both into
  `data/market/authorities.json` (committed), so the basket panel can show a match badge without any
  RPC call on page load. Coingecko returning `null` for an authority is treated as **unknown**, never
  as a match — the badge then reads `CG unknown` and the mismatch count stays honest.
- **Attribution.** `Data provided by CoinGecko` is shown wherever Coingecko data appears; the
  constant lives in `packages/core/src/config.ts`.

## Basket builder

A room's basket is built only from tokens that pass every safety check. The builder lives in
`packages/data/src/basket.ts`. Checks are a pure function (`evaluateCandidate`) over prepared data,
so the rules are unit-tested without network calls; `buildBasket` only fetches, de-dupes and calls it.

**Discovery.** Candidates come from up to three sources — `trending_pools`, `megafilter`, `new_pools`
(default order) — merged by base mint. The deepest pool for a mint wins, and a token found by several
sources keeps all of them. Quote assets and stables (wSOL, USDC, USDT) are never candidates. If one
source fails (for example a plan without megafilter), the run continues and the failure is shown.

**Checks.** Every candidate is printed with pass/fail; every failing check is listed, not just the
first.

| Check | Default threshold | On missing data |
| --- | --- | --- |
| Pool liquidity | ≥ $50,000 | reject (`LOW_LIQUIDITY`) |
| Pool age | ≥ 24 hours | reject (`POOL_AGE_UNKNOWN`) |
| Mint authority | revoked | reject if active or unknown |
| Freeze authority | revoked | reject if active or unknown |
| Top-10 holder concentration | ≤ 60% | reject (`TOP10_UNAVAILABLE`) |
| Honeypot flag | `yes` rejected | `unknown` is a warning by default; `--reject-unknown-honeypot` makes it a failure |
| Community suspicious reports | off by default | warn when any are present |

Thresholds are configurable per run (`BasketConfig` and the `--` flags above). Unknowns fail closed:
a token is never admitted because a number was missing, and a missing value is never rendered as zero.

**Holder concentration.** The builder reads `top_holders`, removes pool addresses and burn addresses,
and takes the top ten of what remains. If fewer than ten real holders are left — so the figure would
understate whales — it falls back to Coingecko's `holders.distribution_percentage.top_10` and emits a
`HOLDERS_PARTIAL` warning, so the change of source is visible. `--no-holder-list` skips the list
entirely and uses the token-info figure.

**Output.** `npm run basket` prints the rules in force, per-source counts, every candidate with its
metrics and reasons, then the admitted basket with the fetch time of each token's data. `--format
json` returns the whole report (`admitted`, `rejected`, `candidates`, `discovery`, `notes`,
`apiCalls`, `generatedAt`) for the game server or tests. Coingecko attribution is printed with it.

Real output from 2026-12-13 (6 candidates, 3 admitted):

```
FAIL  PONKE   liq  $824.7k  age 1085d  top10 50.97% (top_holders)
      ✗ Mint authority is still active: the deployer can mint more supply.
PASS  CLAUDIA liq  $515.1k  age   67d  top10 19.39% (top_holders)
FAIL  DOOD    liq  $441.9k  age  583d  top10 67.06% (top_holders)
      ✗ Top 10 hold 67.06% of supply; the maximum is 60%.
```

## Fill engine and slippage model

`packages/core/src/fills.ts` is pure: it takes a side, size, mid price, pool liquidity, fee and
timestamp, and returns a receipt or a rejection. No network calls, no hidden state.

Constant-product approximation (documented as an approximation, not a route simulation):

```
R = liquidityUsd / 2
buy  effectivePrice = mid × (1 + s/R) × (1 + fee)
sell effectivePrice = mid × (1 − s/(R + s)) × (1 − fee)
```

- `sizeUsd` is the trade notional at mid (`units = sizeUsd / mid`). The cash actually moved is
  `totalUsd`: `sizeUsd + slippageUsd + feeUsd` on a buy, `sizeUsd − slippageUsd − feeUsd` on a sell.
- **Slippage and fee are separate** on the receipt. `slippagePct`/`slippageUsd` are price impact
  before fees; `feeUsd` is the fee. Default fee is 0.30% (`DEFAULT_FEE_RATE`), configurable per call.
- **Position cap:** a single trade may not exceed 5% of pool liquidity
  (`MAX_POSITION_FRACTION_OF_LIQUIDITY`). Rejections return a reason and the cap, so the UI can show
  it. Zero or missing liquidity is rejected instead of producing a fill.
- The receipt carries `midPrice`, `priceBeforeFee`, `effectivePrice`, `slippagePct`, `slippageUsd`,
  `feeRate`, `feeUsd`, `grossUsd`, `totalUsd`, `units`, `liquidityUsd`, `reserveUsd`,
  `positionCapUsd`, `liquiditySharePct`, `source` and `timestamp`.

Example: buying $1,000 against a $100,000 pool at mid $1 → `R = 50,000`, impact `1,000/50,000 = 2%`,
effective price `1.02306`, total cost `$1,023.06` ($20 impact + $3.06 fee).

## Replay data and playback

Replay is the primary demo path (spec 6.5): a real historical window, cached in the repo, played back
at accelerated speed. The two scenarios were approved on 2026-12-14 and fetched from Coingecko the
same day.

| Scenario | Token / pool | Window (UTC) | Real minute candles | Move |
| --- | --- | --- | --- | --- |
| Crash | PONKE · `5uTwG3…eQ6zE` | 2026-12-11 20:00 → 2026-12-12 20:00 | 1,169 | −33.8% close-to-close; −39.4% peak-to-trough |
| Pump | USELESS · `Q2sPHPd…odSp` | 2026-09-03 09:49 → 2026-09-04 09:49 | 1,438 | +87.6% close-to-close; +93.2% trough-to-peak |

**Files.** `data/replays/<id>.json` holds the raw `[timestamp, open, high, low, close, volume]` rows
plus `source`, `endpoint`, `fetchedAt`, network, pool, dex, base/quote metadata, the window, computed
stats and notes. `index.json` is the manifest. Nothing in the file is generated, smoothed or edited by
hand: `npm run replay:build` is the only writer, and it refuses a window with too few candles, an
unexpected mint/pool, or no positive liquidity snapshot.

**Playback.** `packages/core/src/replay.ts` is pure: no clock, no randomness, no network. Tick N maps
to `start + N × tickMs × speed`, so the same tick always yields the same mark. The served price is the
close of the most recent real candle at or before that moment. Between candles the last close is held
and the tick reports `holding: true` plus the mark's age; prices are never interpolated. Defaults are
5 seconds per tick and 480× (40 minutes of market time per tick), so each 24-hour window is 37
rounds (38 price marks including the opening one). `reset()` and `seek(tick)` are deterministic;
`npm run replay:play` prints the marks.

**What is not historical.** Coingecko serves current pool reserves, not historical ones. The file
stores a `reserve_in_usd` snapshot taken at fetch time, held constant during playback, and labels it
as a snapshot in the UI. Prices and volume are historical; liquidity is not. The UI must show both
labels rather than implying the pool depth was the same in September.

## Game server and protocol

`apps/server` is a single Node process: WebSocket for the game, `GET /health` for monitoring,
`GET /` for a banner. It never calls Coingecko — Replay prices come from the committed scenarios, so
a demo works offline. The wire contract is shared through `packages/protocol` and documented in
[`docs/PROTOCOL.md`](docs/PROTOCOL.md).

- **Hidden positions, structurally.** Portfolio marks, fill receipts and the viewer's own seat are
  only ever addressed to that player's socket; broadcasts (`round_started`, `cut`, `game_over`)
  cannot carry a book. At a cut only the eliminated players' positions are revealed. A full-game
  test asserts that no broadcast mentions `positions`, `fills`, `cashUsd` or `portfolio`, and the
  round-trip test over real sockets checks the same from a client's point of view.
- **Round timer.** Round 1 opens at the window's first close; each tick advances one round at
  `tickMs × speed` of market time. A round's deadline and the next cut round are public, so a client
  can render the timer without guessing. With 5 s rounds at 480×, a 24-hour window is 38 rounds.
- **Cuts from the core.** `packages/core`'s `rankStandings` / `resolveCut` rank on exit value (what
  selling everything now would net, not the mid price) with a documented tie-break: PnL, equity,
  join order, then player id. Cuts are spaced evenly and the last cut lands on the final round, so a
  game always ends with one to three winners.
- **Honest settlement.** A cut settles at the price players could trade at during that round, not
  the next tick's price. Fills are stamped with the scenario time (`coingecko:replay`), and held
  marks keep `holding`/`markAgeMs` so a gap in the real data is visible rather than papered over.
- **Eliminated books are frozen.** A spectator's final equity stays exactly the mark that eliminated
  them; it is not re-marked with later prices. The bot runner fails the run if that ever drifts.
- **Reconnect.** `welcome` issues a per-connection `playerId` + `sessionToken`; a matching pair
  reattaches a seat and closes the stale socket (code 4001), so one seat never has two writers.

Run it with `npm run dev:server`, then `npm run bots` for a headless table. Bots use the same
protocol as the browser and only see what a browser would see. See `apps/server/README.md` for the
flags and the module layout.

## How Solana is used

- **Wallet sign-in (devnet only):** `apps/web` uses `@solana/wallet-adapter-react` with Phantom and
  Solflare configured for Solana `devnet`. After connecting, the user signs a one-time off-chain
  challenge (`formatWalletAuthMessage` in `packages/protocol/src/wallet-auth.ts`) containing the
  connection `playerId`, single-use `authNonce`, `devnet` cluster, and `issuedAt` timestamp. The
  server verifies the Ed25519 signature via `tweetnacl` and `@solana/web3.js` (`PublicKey`), rotates
  the nonce to block replays, and ties the verified public key to the player's session and seat
  (including reconnects). No private keys ever exist on the server.
- **Mint & freeze authority checks (Coingecko + on-chain):** Coingecko's token info
  (`mint_authority`, `freeze_authority`) supplies the *expected* state and is one of the basket
  checks — active or unknown authority rejects a token. The Solana network id `solana` used by those
  calls is confirmed by the API's own resource ids (`solana_<mint>`).
  `npm run authorities:check` independently reads each basket mint account from Solana
  **mainnet-beta** with `getAccountInfo` (`jsonParsed`), comparing the live `mintAuthority` /
  `freezeAuthority` against Coingecko. It writes `data/market/authorities.json` (committed, with the
  fetch time, RPC host and a note), and the basket panel renders `on-chain ✓ match`,
  `✗ mismatch`, `CG unknown`, `unavailable` or `not checked` per token with hover details. Coingecko
  `null` is treated as unknown and can never produce a match. Latest run: 12 mints checked, 8
  matches, 0 mismatches, 4 Coingecko-unknown. The check is read-only and signs nothing.
- **Memo receipt at game end (devnet only):** when the server broadcasts `game_over`, it hashes the
  canonical final standings (`canonicalStandingsPayload` in `packages/core/src/receipt.ts`: every
  seated player, survivors first, eliminated players by latest elimination, fixed 6-decimal amounts,
  display names excluded) with sha256 and writes one public Memo transaction
  (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) on devnet:

  ```
  chum/v1 room=<roomId> standings=sha256:<hash> round=<n>/<total> players=<n>
  ```

  The receipt is a separate `memo_receipt` server message after `game_over`, so it never blocks the
  finish path. The winner screen shows the memo text, hash, program, fee payer, signature and a
  Solana Explorer link (`?cluster=devnet`). Signer resolution is `CHUM_MEMO_SECRET_KEY` (64-byte JSON
  array) → `CHUM_MEMO_KEYPAIR` (path) → `~/.config/solana/id.json`; RPC is `CHUM_MEMO_RPC_URL`
  (default `https://api.devnet.solana.com`) and `CHUM_MEMO_RECEIPTS=off` disables writes. A missing,
  unfunded or rejected signer yields an honest `unavailable`/`failed` receipt carrying the same hash
  and reason — **no signature is ever fabricated**. A real devnet write was verified during the
  build: tx `3yw9LBuZin9cQiFTvoLEJ91iKj3YaUDi4mbMyTniCCzbs5SJD3uJqtwEm6MeBPfyokpWn7hogrKQtYr8nTGF2LNu`.

Still planned and not implemented: an optional devnet entry vault (a "Could" item). Every Solana
write in this project is on devnet; nothing touches mainnet or real funds.

## Ground rules

- Paper money only. Nothing here is a wager, and no real funds are at risk.
- Every number shows its source, timestamp and the assumptions behind it.
- Not a route simulator: slippage is a constant-product approximation, stated as such wherever a
  fill is shown.

---

Inspired by the trading battle royale concept. Built from scratch for this hackathon with Coingecko
long-tail data at its core. Everything here was written from 1 Dec 2026.
