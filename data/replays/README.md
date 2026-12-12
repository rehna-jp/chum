# data/replays

Cached OHLCV scenarios for Replay mode, stored as JSON so the demo runs deterministically and
without live data.

Each file will be named `<token>-<window>.json` and will carry:

- `source`: `"coingecko"`
- `endpoint`: `/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}`
- `fetchedAt`: ISO timestamp of the real fetch
- `network`, `poolAddress`, `timeframe`, `aggregate`
- `base` / `quote` token metadata from the response `meta`
- `candles`: `[timestamp, open, high, low, close, volume]` rows exactly as returned

Nothing is generated or smoothed. Empty for now — filled in when Replay mode is built.
