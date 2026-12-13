# Chum

Paper-trading battle royale on long-tail Solana tokens. **Don't be the chum.**

Built for the Coingecko Long Tail hackathon, **Trading & Financial Markets** track. Every price,
fill and result comes from real Coingecko data. All money is paper.

> Status: build order steps 1–3 are done — the Coingecko client (cache, rate limits, provenance),
> the pure fill engine with unit tests, and the basket builder that rejects tokens with a visible
> reason. The game server and frontend are next (see `docs/PROGRESS.md`).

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
| `npm test` | Unit tests: fill engine, basket checks, retry, cache, normalization |
| `npm run typecheck` | TypeScript across all workspaces |
| `npm run build` | Compile the packages |
| `npm run dev` | Not wired yet — no app to serve until the game loop lands |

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

## Layout

```
apps/web/        Next.js frontend (not scaffolded yet)
apps/server/     rooms, tick loop, fills, eliminations (not scaffolded yet)
packages/core/   project constants, fill engine, scoring, storm logic (pure)
packages/data/   Coingecko client, cache, normalizers, basket builder, scripts
data/replays/    cached OHLCV scenarios (JSON)
docs/            SPEC, PROGRESS, screenshots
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
- **Cache.** In-memory plus one JSON file per key under `.cache/coingecko` (gitignored). TTLs are
  per endpoint (prices 15 s, pools 60 s, token info and holders 5 min, networks 24 h). Identical
  concurrent requests are collapsed into one HTTP call.
- **Rate limits.** Requests are spaced 150 ms apart (500 RPM on the Analyst plan). `429` and `5xx`
  are retried with `Retry-After` when present, otherwise exponential backoff with jitter, capped at
  3 retries. `401/403/404` fail fast with the Coingecko `error_code` in the message.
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

## How Solana is used

Mint and freeze authority status currently comes from Coingecko's token info (`mint_authority`,
`freeze_authority`) and is one of the basket checks — active or unknown authority rejects a token.
The Solana network id `solana` used by those calls is confirmed by the API's own resource ids
(`solana_<mint>`).

Planned and not yet implemented: an independent on-chain mint/freeze authority check (a "Should"
item), wallet sign-in (sign a message, no private keys on the server), an optional devnet entry
vault, and a devnet memo receipt with the final standings.

## Ground rules

- Paper money only. Nothing here is a wager, and no real funds are at risk.
- Every number shows its source, timestamp and the assumptions behind it.
- Not a route simulator: slippage is a constant-product approximation, stated as such wherever a
  fill is shown.

---

Inspired by the trading battle royale concept. Built from scratch for this hackathon with Coingecko
long-tail data at its core. Everything here was written from 1 Dec 2026.
