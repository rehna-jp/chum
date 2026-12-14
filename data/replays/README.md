# data/replays

Cached minute OHLCV for Replay mode. Two scenarios, both real long-tail Solana tokens, both fetched
from Coingecko on **2026-12-14** and committed so the demo runs with no live data.

| File | Scenario | Window (UTC) | Candles | Move |
| --- | --- | --- | --- | --- |
| `ponke-crash-2026-12-11.json` | PONKE crash | 2026-12-11 20:00 → 2026-12-12 20:00 | 1,169 | −33.8% close-to-close, −39.4% peak-to-trough |
| `useless-pump-2026-09-03.json` | USELESS pump | 2026-09-03 09:49 → 2026-09-04 09:49 | 1,438 | +87.6% close-to-close, +93.2% trough-to-peak |

`index.json` is a manifest for UIs and tests; it is generated with the files.

## Provenance

Each file carries:

- `source`: `"coingecko"` and `attribution`: `"Data provided by CoinGecko"`.
- `endpoint`: `/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}`.
- `fetchedAt`: ISO time of the real Coingecko fetch (the file's `mtime` is not the source of truth).
- `network`, `poolAddress`, `dexId`, `timeframe: "minute"`, `aggregate: 1`, `currency: "usd"`.
- `base` / `quote` token metadata from the response `meta`.
- `window`: requested start/end as ISO and epoch seconds.
- `liquidity`: a `reserve_in_usd` **snapshot** taken at fetch time. Coingecko does not serve
  historical pool reserves, so this is not the reserve during the window. It is held constant for
  playback and must be labelled as a snapshot in the UI. `usd` is `null` if Coingecko did not return
  one; the game must fail closed rather than invent a number.
- `stats`: counts, first/last close, close-to-close change, peak-to-trough drawdown and
  trough-to-peak runup, all computed from the candle closes.
- `candles`: `[timestamp, open, high, low, close, volume]` rows exactly as returned, oldest first.
- `notes`: what is real, what is a snapshot, and how gaps are handled.

## Gaps are data, not errors

Coingecko skips minute intervals with no swaps (`include_empty_intervals=false`). Those gaps are
kept. The playback holds the previous close across a gap and reports the mark's age and
`holding: true`, so the UI can show "last trade 4m ago". No candle is interpolated or generated.

## Regenerating

```bash
npm run replay:build                          # both scenarios
npm run replay:build -- --only ponke-crash-2026-12-11
npm run replay:build -- --fresh               # bypass the HTTP cache
npm run replay:play -- --id useless-pump-2026-09-03
```

The builder validates coverage and the approved mint/pool, and refuses to write a file with fewer
than 30 candles or without a positive liquidity snapshot. The Playback engine itself lives in
`packages/core/src/replay.ts`; the loader/validator in `packages/data/src/replay.ts`.
