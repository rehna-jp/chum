# Chum: Project Spec

A paper-trading battle royale that teaches long-tail token risk, built on Coingecko API data and Solana.

**Working name:** Chum (tagline: *Don’t be the chum.*)\
**Hackathon:** Long Tail by Coingecko API and Superteam Earn\
**Track:** Trading & Financial Markets (enter this track only; one project, one track)\
**Track lens:** Are the numbers right, and is the risk handled?\
**Winner announcement:** 22 Dec 2026\
**Deadline:** about 6 days from 10 Dec 2026. Confirm the exact time on the listing.

## 1. One-paragraph summary

Chum is a multiplayer paper-trading arena. Players join a room with an equal virtual bankroll and trade a basket of real long-tail Solana tokens (memecoins, new launches, tokenized stocks). Every fill is priced from live Coingecko pool data, with slippage modeled from real pool liquidity. Every round the lowest PnL is eliminated. The last players standing win. After the game each player gets a risk report showing what slippage, concentration and bad sizing cost them. There is also a Replay mode that plays a real historical crash from OHLCV data. Players sign in with a Solana wallet, and an optional devnet deposit shows on-chain entry and payout.

**Pitch framing (important):** this is not a gambling game. It is a safe practice environment for the skills people currently learn by losing money: sizing positions, reading liquidity, avoiding rugs. All money is paper. Do not describe it as wagering anywhere.

## 2. Why this fits the judging criteria

- **Usefulness:** practice for long-tail risk without losing funds.
- **Coingecko data at work:** the basket, prices, slippage, storms, replay and report all come from Coingecko.
- **Execution:** one repo, one command to run, a seeded Replay room that works offline from cached data.
- **Solana:** wallet sign-in, on-chain mint and freeze authority verification, devnet vault, memo receipt.
- **Design and demo:** 3-minute story defined in section 10.
- **Track lens:** every assumption is displayed next to every number.

## 3. Hard rules (do not break)

1. Never commit API keys. Use `.env` and a committed `.env.example` with placeholders.
2. Never fabricate prices or results. If data is missing, show an error state or skip the token. Cached real data is fine if labeled as cached.
3. Show Coingecko attribution wherever Coingecko data appears (follow the Coingecko attribution guide).
4. Build only during the hackathon (from 1 Dec). Do not copy code, README text or assets from any other project. Credit the inspiration in the README.
5. Coingecko data must be core. Solana must be meaningfully used.
6. No slides or mock-ups: everything shown must work.

## 4. Tech stack

- **Frontend:** Next.js (TypeScript), Tailwind, Solana wallet-adapter (Phantom, Solflare), a lightweight chart library (lightweight-charts or recharts).
- **Game server:** Node.js (TypeScript) with WebSocket (ws or socket.io). Holds room state, hidden positions, the tick loop and the elimination logic.
- **Data layer:** a Coingecko client module with a cache (in-memory plus a JSON file for Replay data) and rate-limit handling.
- **Solana:** @solana/web3.js and @solana/spl-token on devnet.
- **Storage:** SQLite or plain JSON files. No database setup for judges.
- **Deploy:** Vercel for the frontend, Railway or Render for the game server. Also provide `docker compose up` or `npm run dev` for local runs.

## 5. Coingecko API usage

Base URL for Pro keys: `https://pro-api.coingecko.com/api/v3`. Auth header: `x-cg-pro-api-key`. The Solana network id is `solana`. **The agent must verify exact endpoint paths and response fields with the Coingecko Docs MCP before coding.** The list below is the intended mapping, not a guarantee.

| Need | Endpoint family |
| --- | --- |
| Find candidate tokens | onchain new pools, trending pools, megafilter (Analyst plan) |
| Token security flags | onchain Token Info (mint authority, freeze authority, honeypot or security data) |
| Holder concentration | onchain top holders for a token |
| Liquidity and pool choice | onchain token top pools (use reserve in USD as liquidity) |
| Live price marks | onchain simple token price for a Solana address; WebSocket streaming as a stretch |
| Historical candles | onchain pool OHLCV (minute timeframe) |
| Volatility for storms | derived from pool OHLCV |
| Tokenized stocks and RWA | RWA endpoints or category data, if available on the key |

Setup for the coding agent:

```
npx skills add coingecko/skills -g -y
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp
```

**The API key form closes 12 Dec, 23:59 UTC. Claim it first.** Analyst plan: 500k calls, 500 RPM, until 31 Dec.

## 6. Core features

### 6.1 Basket builder (the safety filter)

Build each room’s token basket from Coingecko data. A token is admitted only if all checks pass:

- Pool liquidity above a minimum (for example 50,000 USD).
- Pool age above a minimum (for example 24 hours), so brand-new rugs are excluded.
- Mint authority and freeze authority revoked (from Coingecko Token Info, double-checked on-chain with Solana RPC).
- Top-10 holder concentration below a threshold (for example 60 percent, excluding known pool and burn addresses if flagged).
- Not flagged by Coingecko security data.

The UI has a Basket panel showing every candidate, pass or fail, and the reason. Rejected tokens being visible is a feature: it demonstrates risk handling.

### 6.2 Fill engine (slippage model)

For a trade of size `s` USD against a pool with liquidity `L` USD, treat each side of the pool as `R = L / 2`. Constant-product approximation:

- Buy effective price = mid × (1 + s / R) × (1 + fee)
- Sell effective price = mid × (1 − s / (R + s)) × (1 − fee)
- Fee default 0.30 percent, configurable.
- Position cap: a single trade may not exceed 5 percent of pool liquidity. Show the cap in the UI.

The fill receipt shows: mid price, effective price, slippage in percent and USD, fee, pool liquidity used, price source and timestamp. State clearly in the README that this is an approximation of AMM execution, not an exact route simulation.

### 6.3 Game loop

- Room has 4 to 16 players, equal bankroll (for example 10,000 paper USD), a basket of 6 to 10 tokens.
- Round length: 90 seconds live (configurable), 5 to 10 seconds per round in Replay.
- Players place market buy and sell orders. Positions are hidden from other players until the cut.
- At each cut: mark all portfolios to the exit price (what they would actually net after slippage, not the mid price), rank by PnL, eliminate the lowest N, then reveal all positions of the eliminated players.
- Last 1 to 3 players are winners.
- Marking to exit value is what makes thin tokens dangerous. This is the core teaching mechanic.

### 6.4 Storms (real-data driven, no fake prices)

A storm is a short window where effective liquidity is multiplied down (slippage rises). Storm intensity is scaled by recent realized volatility computed from Coingecko OHLCV. Storms never invent prices. Show the volatility number that triggered each storm. Use a seeded random generator so the trigger time is reproducible.

### 6.5 Replay mode (primary demo path)

Pick a real historical window for a long-tail token or basket (a known crash or pump). Pull minute OHLCV from Coingecko, cache it in the repo as JSON, and play it back at accelerated speed. This works with no live data, is deterministic, and makes the numbers verifiable. Include at least two replay scenarios. Label cached data with its fetch date and source.

### 6.6 Post-game risk report

Per player:

- Total slippage cost (USD and percent of bankroll).
- Largest concentration (percent in one token) and that token’s liquidity.
- Liquidity-adjusted exposure: how much of the pool each position represented.
- Best and worst decision (by realized and marked PnL).
- One plain-language takeaway.

### 6.7 Solana integration

1. **Wallet sign-in:** connect wallet, sign a message to authenticate. No private keys on the server.
2. **On-chain token verification:** read mint and freeze authority from the token mint account via Solana RPC and compare with Coingecko Token Info. Show a match badge.
3. **Optional devnet entry vault:** player sends devnet USDC (or SOL if USDC is hard) to an escrow address to join a staked room. Winners get a devnet payout from the server. Simplest acceptable version is transfer-based escrow. An Anchor program is only worth it if the builder has used Anchor before. Label this clearly as devnet and paper-trading with no real value.
4. **Memo receipt (cheap and visible):** at game end, write a Solana Memo transaction on devnet containing the room id and a hash of the final standings. Show the signature in the UI.

## 7. Data model (minimum)

- `Room { id, mode(live|replay), config, basket[], players[], round, status }`
- `Token { mint, symbol, poolAddress, liquidityUsd, security{}, holders{}, passed, reasons[] }`
- `Player { wallet, bankroll, positions{mint: units}, fills[], alive }`
- `Fill { player, mint, side, sizeUsd, mid, effective, slippagePct, feeUsd, liquidityUsd, source, ts }`
- `Standings { round, ranks[], eliminated[] }`

## 8. Suggested repo structure

```
chum/
  apps/web/            Next.js frontend
  apps/server/         game server (rooms, tick loop, fills)
  packages/core/       fill engine, scoring, storm logic (pure, unit tested)
  packages/data/       Coingecko client, cache, basket builder
  data/replays/        cached OHLCV scenarios (JSON)
  docs/                screenshots, demo script
  .env.example
  README.md
```

Keep `packages/core` pure and unit tested. Judges on this track care that the numbers are right: write tests for the slippage math, the exit-value marking and the elimination ranking.

## 9. Build plan (10 Dec to submission)

**Day 1 (10 Dec):** Claim API key. Create repo. Install Coingecko MCP, Docs MCP and Skill. Confirm endpoint shapes. Build the Coingecko client with caching. Pull and store one real token set.

**Day 2 (11 Dec):** Fill engine plus unit tests. Basket builder with security filter and reasons. Basic UI for basket and a single-player trade ticket.

**Day 3 (12 Dec):** Game server: rooms, hidden positions, tick loop, cut logic, exit-value marking. Replay mode working end to end with one scenario.

**Day 4 (13 Dec):** Multiplayer over WebSocket, wallet sign-in, elimination reveal screen, storms. Second replay scenario.

**Day 5 (14 Dec):** Post-game risk report. On-chain mint authority check. Devnet vault (or memo receipt only if time is short). Attribution everywhere.

**Day 6 (15 Dec):** Deploy. Record the demo video early. Write the README. Screenshots or GIFs. Final key and secrets check.

**Buffer (until deadline):** bug fixes only, no new features.

### Scope tiers

- **Must:** basket filter, fill engine with visible assumptions, game loop with cuts, Replay mode, risk report, wallet sign-in, attribution, README, demo video.
- **Should:** live mode with polled prices, storms, on-chain authority check, memo receipt.
- **Could:** devnet vault payout, WebSocket price streaming, tokenized stock room.
- **Cut:** MagicBlock or TEE rollups, VRF, real-money pots, mobile app, Anchor program unless already experienced.

## 10. Demo video script (3 minutes max)

1. **0:00 to 0:30:** The problem. Long-tail traders lose money to thin liquidity, slippage and rugs that charts do not show.
2. **0:30 to 1:30:** Replay room of a real crash. Players trade, each fill shows its slippage, someone gets cut and their hidden positions are revealed.
3. **1:30 to 2:15:** Basket panel showing a rejected token with the Coingecko security reason, plus the on-chain mint authority match badge.
4. **2:15 to 3:00:** Post-game risk report, then the wallet sign-in and the devnet memo receipt (or payout) signature.

## 11. Submission checklist

- [ ] Live app or demo link
- [ ] Public GitHub repo, no keys in history
- [ ] Demo video up to 3 minutes, publicly viewable (YouTube, Loom or X)
- [ ] README with setup steps, `.env.example`, a short How Coingecko API is used section, a How Solana is used section, 2 to 4 screenshots or GIFs
- [ ] README credit line: *Inspired by the trading battle royale concept. Built from scratch for this hackathon with Coingecko long-tail data at its core.*
- [ ] README states everything was built from 1 Dec
- [ ] Coingecko attribution visible in the UI
- [ ] Entered in Trading & Financial Markets only

## 12. Risks and mitigations

- **Time:** Replay mode first. It is the safest demo and needs no live data.
- **Rate limits and API failures:** cache aggressively, ship cached Replay data in the repo, show clear error states.
- **Price manipulation in thin pools:** minimum liquidity, pool age, TWAP over a short window for marks, trade size caps. Explain this in the README.
- **Perceived as a game, not a tool:** keep the README and report precise and sober. The name is playful, the numbers are not.
- **Legal:** paper money only. Devnet assets have no value. No wagering language.

## 13. Instructions for the coding agent

Build in the order of section 9. Before writing any Coingecko call, query the Docs MCP to confirm the endpoint and fields. Keep core logic pure and tested. After each day’s work, update the README sections for Coingecko and Solana usage so nothing is left for the last hour. Ask the human before adding any dependency that needs paid keys. Never print or commit secrets.
