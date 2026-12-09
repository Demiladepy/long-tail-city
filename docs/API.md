# Long Tail City: Backend API (DRAFT v0)

Owner: Seat B (Data & Backend). Status: **proposal, review before building against it.**
Anything marked **OPEN** needs a team decision. Mock responses live in `docs/mocks/`.

## Ground rules
- The CoinGecko key stays on the server. The app never sees it and never calls CoinGecko directly.
- Events state **facts only** (what changed, by how much, how fast). No opinions, no "scam" or "rug" labels.
- Every building carries `last_updated` so the app can show how fresh the data is.
- Field names below are the contract. If one changes, announce it in the group chat before pushing.

## REST endpoints

| Method | Path | Returns | Mock |
|---|---|---|---|
| GET | `/health` | `{ ok, callsThisHour, hourStartedAt }` | n/a |
| GET | `/city` | Snapshot: `buildings[]` and `graveyard[]` | `city.json` |
| GET | `/building/:id/check` | Facts for the check card | `building-check.json` |
| GET | `/block/:wallet` | Buildings matching the wallet's holdings | `block.json` |

`:id` is the building id (the building's main pool address).

### Building object
`id`, `symbol`, `name`, `status`, `liquidity_usd`, `peak_liquidity_seen_usd`, `created_at`, `last_updated`

- `status` is one of `standing`, `cracked`, `collapsed`.
- `peak_liquidity_seen_usd` is the peak **since we started watching**, not all-time. The app should label it "peak seen".
- Graveyard entries also have `collapsed_at` and `lifespan_seconds`.

### Errors
Non-2xx responses return `{ "error": "short message" }`. The app should show its last good snapshot instead of an empty city.

## WebSocket: `/city/stream` (not built yet)
JSON messages, one event per message. On connect the server sends a hello. If the socket drops, reconnect and **re-fetch `/city`** to resync.

| `type` | When | Extra fields |
|---|---|---|
| `hello` | On connect | `server_time` |
| `rise` | A new pool appears | `building_id`, `symbol`, `liquidity_usd`, `at` |
| `update` | Liquidity changes but no threshold is crossed | `building_id`, `liquidity_usd`, `at` |
| `crack` | Crack rule fires | `building_id`, `symbol`, `reserve_drop_pct`, `window_seconds`, `confirmed_by`, `at` |
| `collapse` | Collapse rule fires | `building_id`, `symbol`, `peak_liquidity_seen_usd`, `lifespan_seconds`, `at` |

See `event-rise.json` and `event-crack.json` for examples.

## Crack and collapse rules (thresholds tunable until the 13 Dec freeze)
**Crack:** reserves drop by at least 50% within 15 minutes **and** a liquidity-removal event confirms it. A reserve drop alone is not enough.

**Collapse:** liquidity falls below $1,000, or drops 90% or more in a single event.

Two safeguards I'm proposing (**OPEN**, confirm with the team):
1. **Migration filter.** A token moving to another pool can look like liquidity being pulled. Before firing a crack, check whether the same token gained liquidity in a different pool within the same window. If so, treat it as a migration and do not crack.
2. **Main pool.** A token can have several pools. Proposal: the building is the pool with the highest liquidity at the time it is first seen, and it keeps that pool id.

## Open questions for the team
1. Can a `cracked` building return to `standing` if liquidity recovers? Proposal: yes, if it climbs back above 50% of its peak seen.
2. Do we show the migration case in the app at all, or just ignore it?
3. How many buildings go in `/city`? Proposal: the top 30 Solana pools by liquidity, to protect API credits.
