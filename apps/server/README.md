# apps/server

Node + TypeScript + WebSocket game server: rooms, hidden player positions, tick loop, cuts, and
the elimination ranking. Not scaffolded yet; it starts after the pure game logic in
`packages/core` is tested.

The server is the only place that may touch `COINGECKO_API_KEY`. Browser clients get data through
the server, never from Coingecko directly.
