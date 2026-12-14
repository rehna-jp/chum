# AGENTS.md: Chum (working name)

Paper-trading battle royale on long-tail Solana tokens. Built for the Coingecko Long Tail hackathon, **Trading & Financial Markets** track.
Track lens: *are the numbers right, and is the risk handled?*

- Full spec: `docs/SPEC.md`. Read the relevant section before starting any feature.
- Progress log: `docs/PROGRESS.md`. Read it first every session, update it last.

## Hard rules (never break)
1. Never commit secrets. Keys live in `.env` (gitignored). Keep `.env.example` with placeholders only.
2. Never fabricate prices, fills or results. If data is missing, show an error state or skip the token. Cached real data is fine if labeled with fetch date and source.
3. Show Coingecko attribution wherever its data appears.
4. Before writing any Coingecko call, confirm the endpoint path and response fields with the Coingecko Docs MCP. Do not guess.
5. Paper money only. No wagering language anywhere in the UI or README.
6. No copied code or text from other projects. Everything is built from scratch during the hackathon.
7. Ask the human before adding any dependency that needs a paid key.

## Stack
Next.js + TypeScript + Tailwind (apps/web), Node + TypeScript + WebSocket (apps/server), Solana wallet-adapter + @solana/web3.js (devnet), SQLite or JSON files for storage.

## Layout
```
apps/web/        frontend
apps/server/     rooms, tick loop, fills, eliminations, headless bots
packages/core/   fill engine, scoring, standings/cuts, Replay playback (pure, unit tested)
packages/data/   Coingecko client, cache, basket builder, Replay loader
packages/protocol/  shared wire types + validation for client <-> server
data/replays/    cached OHLCV scenarios (JSON)
docs/            SPEC.md, PROTOCOL.md, PROGRESS.md, screenshots
```

## Commands
- `npm install` — install workspace dependencies.
- `npm run fetch:token` — Coingecko smoke test: one real Solana token end to end. Needs `COINGECKO_API_KEY` in `.env` (see `.env.example`). The key is never printed.
- `npm run basket` — build a basket from live data with every pass/fail reason.
- `npm run replay:build` / `replay:play` — refetch or inspect the cached Replay scenarios.
- `npm run dev:server` — build packages, then run the WebSocket game server (default `ws://127.0.0.1:8787`).
- `npm run bots` — play a full headless game against a running server.
- `npm test` — unit tests across `packages/*` plus room/socket invariants in `apps/server`.
- `npm run typecheck` — build, then TypeScript across all workspaces.
- `npm run build` — compile `packages/*` and `apps/server`, in dependency order.
- `npm run lint` — currently an alias for typecheck; a real linter lands with the web app.
- `npm run dev` — not wired yet; the web app is the remaining app.

## Build order
1. Coingecko client with cache and rate-limit handling
2. Fill engine (slippage, fees, position cap) with unit tests
3. Basket builder with security filter and visible reject reasons
4. Game loop: rooms, hidden positions, exit-value marking, cuts
5. Replay mode end to end (primary demo path)
6. Wallet sign-in, multiplayer, storms
7. Risk report, on-chain mint authority check, memo receipt
8. Deploy, README, demo video

## Working style
- Keep `packages/core` pure. Write tests for slippage math, exit-value marking and elimination ranking.
- The project name is a single constant in `packages/core/config.ts`. Never hardcode it elsewhere.
- Small commits. After each task, update `docs/PROGRESS.md` and the README sections "How Coingecko API is used" and "How Solana is used".
- Features beyond the "Must" tier in the spec wait until all Must items work.
