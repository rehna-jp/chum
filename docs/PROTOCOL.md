# Wire protocol

Shared types live in `packages/protocol` (`src/messages.ts`) and are imported by both the server and,
later, the web client. The runtime validator is `src/parse.ts`. The version is
`PROTOCOL_VERSION` (currently `1`); the server publishes it in `welcome` and `GET /health`.

Transport: one WebSocket per player, JSON text frames, `maxPayload` 16 KB. Binary frames are
rejected. HTTP is only `GET /health` (and a small `GET /` banner).

## Rules that matter

1. **Nothing arriving from a socket is trusted.** Every client frame goes through
   `parseClientMessageJson`, which checks the type, every field, numeric finiteness and length
   limits. A bad frame gets an `error` message, never a dropped connection or a crash.
2. **A book belongs to one player until a cut reveals it.** The public half of `ServerMessage`
   carries no position, cash balance or fill. `room_state.you` is built per socket, `portfolio`
   is the owner's mark, and `order_ack` / `order_rejected` go to the ordering socket only.
   `apps/server/test/hidden.test.ts` asserts this over a full game, and
   `PRIVATE_SERVER_MESSAGE_TYPES` lists the frames that must never be broadcast.
3. **A cut settles at the price players could trade at.** The room settles round `R` at
   `playback.at(R - 1)`, so a cut can never be decided by a price nobody saw.
4. **Eliminated players' books are frozen.** A spectator's final result must not drift with later
   prices; `cut.standings` and the player's own seat report the same mark forever.

## Client → server

| `type` | Fields | Notes |
| --- | --- | --- |
| `ping` | — | Answered with `pong`. |
| `list_rooms` | — | Answered with `room_list`. |
| `set_name` | `displayName` | 1–24 chars after cleaning; unique inside a room. |
| `auth_wallet` | `wallet`, `signature`, `issuedAt` | Verifies Ed25519 signature over `formatWalletAuthMessage` (`devnet` only) and ties the session to `wallet`. |
| `clear_wallet` | — | Detaches the verified wallet from the connection (and lobby seat). |
| `create_room` | `scenarioId`, `displayName?`, `maxPlayers?` | `maxPlayers` 2–16. The creator is host and first seat. |
| `join_room` | `roomId`, `displayName?`, `resume?` | `roomId` is upper-cased. `resume = { playerId, sessionToken }` reattaches a seat. |
| `leave_room` | — | Lobby: frees the seat. Mid-game: forfeit, book stays hidden. |
| `start_game` | — | Host only, lobby only, at least `minPlayers` seated. |
| `place_order` | `mint`, `side` (`buy`/`sell`), `sizeUsd`, `clientOrderId?` | Notional at mid; the fill engine applies impact and fee. |

Limits are exported from `parse.ts`: `MAX_DISPLAY_NAME_LENGTH = 24`, `MAX_ORDER_SIZE_USD = 1e9`,
`MAX_MESSAGE_BYTES = 16 * 1024`.

## Server → client

| `type` | Audience | Meaning |
| --- | --- | --- |
| `welcome` | one socket | Protocol version, connection `playerId`, resume `sessionToken`, `authNonce`, `solanaCluster`, scenarios, limits. |
| `wallet_authed` | **one socket** | Confirms the verified devnet `wallet` (or `null` after `clear_wallet`) bound to the session. |
| `pong` | one socket | `ping` reply. |
| `room_list` | one socket | Lobby index (`PublicRoomSummary[]`). |
| `room_state` | **one socket** | `PublicRoomState` plus `you: PrivateSeat` for that socket only. |
| `round_started` | room | Round number, deadline, next cut round, and that round's public mark. |
| `portfolio` | **owner** | The player's own exit-value mark for the round. |
| `order_ack` | **owner** | `PortfolioFill` receipt: mid, effective price, slippage, fee, source, timestamp. |
| `order_rejected` | **owner** | `code` + a player-facing message. |
| `cut` | room | Full ranking of everyone alive, plus positions of the players this cut eliminated. |
| `game_over` | room | Winners, final standings, scenario, attribution. |
| `player_joined` | room | Public player descriptor. |
| `player_left` | room | `reason` is `left`, `disconnected` or `forfeited`. |
| `error` | one socket | `ServerErrorCode` + message; never closes the socket. |

`cut.standings` includes the players being eliminated (ranked at the cut). `cut.revealed` contains
only them; survivors stay hidden. `PRIVATE_SERVER_MESSAGE_TYPES` covers `room_state`, `portfolio`,
`order_ack`, `order_rejected` and `wallet_authed` — the frames the server must build per socket, never broadcast.

## Reconnect

`welcome` issues a fresh `playerId` and `sessionToken` per connection. To resume:

```json
{ "type": "join_room", "roomId": "AB12CD34",
  "resume": { "playerId": "…", "sessionToken": "…" } }
```

A matching pair adopts the seat; a socket still holding it is closed with code `4001`
(`seat resumed from another connection`). A mismatched token is an `INVALID_FIELD` error, so a
guess cannot steal a seat.

## Error codes

`INVALID_MESSAGE`, `UNKNOWN_TYPE`, `INVALID_FIELD`, `NOT_IN_ROOM`, `ALREADY_IN_ROOM`,
`ROOM_NOT_FOUND`, `ROOM_FULL`, `ROOM_STARTED`, `NOT_HOST`, `NOT_ENOUGH_PLAYERS`,
`GAME_NOT_RUNNING`, `ELIMINATED`, `UNKNOWN_TOKEN`, `UNKNOWN_SCENARIO`, `TOO_MANY_ROOMS`, `AUTH_FAILED`,
`INTERNAL_ERROR`.

## Round and cut schedule

One round per Replay price mark, plus the opening mark: round 1 opens at the window's first close and
round N uses tick N−1, so a 24-hour window at 5 s rounds and 480× is 37 ticks, 38 rounds and 38
marks. Cuts are spaced evenly:
`ceil((players − maxWinners) / cutCount)` cuts at `round(k × totalRounds / cuts)`, with the final cut
on the last round and `minSurvivors = maxWinners`. The number of rounds therefore depends on
`tickMs × speed`; the game always lasts `window / speed` in wall-clock time, so a faster tick means
more rounds, not a shorter replay.
