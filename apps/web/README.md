# apps/web

Next.js + TypeScript + Tailwind frontend (`@chum/web`).

Implemented screens:
- `/` — Basket panel showing all discovered candidates (`All` / `Admitted` / `Rejected`) with pass/fail badges, security metrics, and rejection reasons, plus Replay scenario cards and method/assumptions.
- `/token/[mint]` — Token view for both market-snapshot candidates and Replay scenarios (`PONKE`, `USELESS`), with an interactive SVG price/volume chart, security/scenario facts, a Trade Ticket showing the live fill preview before confirming (mid, effective price, slippage, fee, pool liquidity, 5% cap), and a paper fill receipt.
- `/play` — Multiplayer Replay room connected over WebSocket to `apps/server`: room browser & waiting lobby, devnet wallet sign-in (Phantom / Solflare), live round countdown & observed-mark chart, live trade ticket & fill history, private portfolio (mid value vs exit value), hidden-position leaderboard, animated elimination reveal showing cut players' positions, winner screen, and a private post-game risk report.

Run locally from the repo root with `npm run dev:server` (WebSocket server on `ws://127.0.0.1:8787`) and `npm run dev` (Next.js app). Every CoinGecko-backed panel carries `Data provided by CoinGecko` (`COINGECKO_ATTRIBUTION` in `packages/core/src/config.ts`).

Next: render volatility storms and liquidity contraction in the room UI.
