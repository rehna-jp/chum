# apps/server

Node + TypeScript + WebSocket (`ws`) game server. It owns rooms, the tick loop, the round timer,
hidden player positions, fills, cuts and the final ranking. Prices come from the cached Replay
scenarios; there is no live feed and no network call at runtime beyond the server's own port.

The wire contract lives in `packages/protocol` — see [`docs/PROTOCOL.md`](../../docs/PROTOCOL.md).

## Run

```bash
npm install
npm run dev:server            # builds packages, then runs tsx src/main.ts
npm run dev:server -- --port 8791 --tick-ms 300 --speed 6000
```

Compiled: `npm run build && node apps/server/dist/main.js`.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port` | `8787` (env `PORT`) | WebSocket + HTTP port |
| `--host` | `127.0.0.1` (env `HOST`) | Bind address |
| `--tick-ms` | `5000` | Wall-clock milliseconds per round |
| `--speed` | `480` | Market ms per real ms (480× = 40 market minutes per round) |
| `--min-players` | `4` | Players needed to start (spec says 4–16) |
| `--max-players` | `16` | Room cap |
| `--bankroll` | `10000` | Starting paper USD |
| `--cut-count` | `1` | Players removed per cut |
| `--max-winners` | `3` | Last players standing (clamped to room size) |
| `--fee` | `0.003` | Swap fee per fill |
| `--max-rooms` | `32` | Concurrent rooms |
| `--quiet` | off | Only log room lifecycle lines |

`GET /health` returns `{ ok, project, protocolVersion, uptimeMs, rooms, connections, mode,
scenarios, attribution }`; `GET /` is a small banner. Everything else is WebSocket.

## Headless players

`npm run bots` (root) starts a full game with no UI: one host bot creates the room, the rest join,
the host starts it, everyone trades, the final table prints.

```bash
npm run bots                                     # 8 bots, crash scenario, localhost:8787
npm run bots -- --players 6 --verbose
npm run bots -- --scenario useless-pump-2026-09-03
npm run bots -- --url ws://127.0.0.1:8791
```

Bots speak the same protocol as a browser and only see public marks, public standings and their own
private portfolio. Each bot is deterministic per seed, with a small seeded personality (size
aggression, entry window, dip trigger) so two bots on the same strategy do not place identical
orders. The orchestrator exits non-zero if the game does not reach `game_over`, or if an eliminated
bot's reported equity differs from the equity the cut marked it at — that would mean a spectator's
book had drifted.

## Layout

```
src/room.ts        room state machine: lobby, tick, orders, cuts, outbox (no timers/sockets)
src/server.ts      ws routing, join/create/leave/start/resume, room timers, /health
src/scenarios.ts   loads and validates cached scenarios, builds public descriptors per room
src/bot.ts         headless player: 4 seeded strategies over the real protocol
src/main.ts        CLI, banner, SIGINT/SIGTERM
src/cli.ts         tiny --flag parser
src/scripts/run-bots.ts  bot orchestrator
test/              room invariants, hidden-position guarantee, real-socket end-to-end
```

`Room` is pure of timers: `GameServer` calls `room.tick()` on an interval and drains
`room.drainEvents()`, routing `audience: "room"` events to the room and `audience: "player"` events
to exactly one socket. That is why a whole game can be tested in milliseconds with a counter clock,
and why hidden positions are a structural property rather than a convention.

## Numbers to trust

- Every fill is priced by `packages/core`'s fill engine against the scenario's price and the pool
  liquidity snapshot, at the fee rate above.
- A fill receipt is stamped with the **historical** scenario time (`source: "coingecko:replay"`), not
  the wall clock, so it can be checked against the cached candles.
- When a minute has no candle, the previous close is held and the mark carries `holding: true` plus
  `markAgeMs`. The UI must show staleness; the server does not invent a price.
- Liquidity is a current pool-reserve snapshot held constant for the window, and each room's
  `scenario.disclosure` says so out loud, along with the fact that Replay is not a basket admission.
