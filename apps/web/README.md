# apps/web

Next.js + TypeScript + Tailwind frontend. Not scaffolded yet — the UI lands after the fill engine
and basket builder (build order steps 2–3), so it can render real numbers instead of placeholders.

Planned panels: basket (pass/fail with reject reasons), trade ticket with a fill receipt, round
timer, cut/reveal screen, and the post-game risk report.

Every Coingecko-backed number must carry `Data provided by CoinGecko` (constant in
`packages/core/src/config.ts`).
