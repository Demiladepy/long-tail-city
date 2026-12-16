# Long Tail City: Backend API (v1, updated for the approved 9 Dec plan)

Source of truth: the project plan's API contract plus the approved 9 Dec proposal.
Mocks in `docs/mocks/` follow this file. Seat B owns these endpoints. Contract changes
are announced in the group chat before they are pushed.

## Ground rules
- The CoinGecko key stays on the server. The app never calls CoinGecko directly.
- Events state facts only. No opinions, no "scam" or "rug" labels.
- Life expectancy is a **measured rate from our own data**, never a prediction.
- Show "Data by CoinGecko API" wherever the data appears.

## Endpoints
Deployed: `https://long-tail-city-api.fly.dev` (Fly, one always-on machine in London, volume on `backend/data`). Stream: `wss://long-tail-city-api.fly.dev/v1/city/stream`. `/debug/*` needs `DEBUG_TOKEN`.

| Method | Path | Status | Mock |
|---|---|---|---|
| GET | `/health` | built | n/a |
| GET | `/v1/city/snapshot` | built (live with a CoinGecko key; mock marked `source: "mock"` without) | `snapshot.json` |
| WSS | `/v1/city/stream` | built | `stream-events.json` |
| GET | `/v1/building/:id/check` | built (live with a key; mock marked `source: "mock"` without) | `building-check.json` |
| GET | `/v1/block/:wallet?device_id=`, `/v1/block?device_id=` | built (Seat C) | `block.json` |
| POST | `/v1/watch` | built (Seat C) | `watch.json` |
| DELETE | `/v1/watch` | built (Seat C) | `watch.json` |
| GET | `/v1/watch/:device_id` | built (Seat C) | `watch.json` |
| POST | `/v1/push/register` | built (Seat C) | `watch.json` |
| GET | `/v1/tombstones?since=` | built (default last 24 h; mock without a key) | `tombstones.json` |
| GET | `/v1/obituary/today`, `/v1/obituary/today.png` | built (yesterday, UTC; 1200×675 PNG; mock without a key) | n/a |
| POST | `/v1/swap/order`, `/v1/swap/execute` | built (Seat C) | n/a |
| POST | `/v1/flag/tx`, `/v1/flag/submit` | built (Seat C) | n/a |
| POST | `/v1/push/mute`, `/v1/push/test`, `/v1/exit/timing` | built (Seat C) | n/a |
| GET | `/v1/stats/usage` | built (Seat C) | n/a |

## Buildings
- `id` is `solana:<first_pool_address>` and **stays stable** for the life of the token (OPEN, see below).
- `current_pool` is the pool the token trades in now. It changes when a token graduates.
- `status` is `scaffolding | alive | cracking | collapsed`.
  - `scaffolding`: token is still on a launchpad bonding curve.
  - `cracking` and `collapsed`: see the rules below.
- Stock buildings are view-only. No buy or sell path.

## Stream events
`trades`, `rise`, `crack`, `collapse`, `price`, and new: **`graduate`** (`building_id`, `from_pool`, `to_pool`, `source`, `ts`).
A graduation moves a building up a level. It is never a crack or a collapse.
`source` is `pointer` (CoinGecko named the new pool) or `inferred` (a new pool appeared for a token still on its curve).

How the server makes them (src/city/stream.ts):
- On connect the server sends `{"type":"hello","source":"live"|"mock","ts"}`. Mock snapshots never stream.
- `crack` and `graduate` come straight from the detector; `collapse` only with its named tombstone.
- `rise`, `trades`, `price` come from comparing snapshots every 5 s. `trades.count` is CoinGecko's 5-minute trade count scaled to the time since the building's last refresh (max 20): it lights windows at the real pace, it is not a list of single trades.
- `price.change_24h_pct` can be `null` (same rule as the snapshot).
- One-way: anything a client sends is ignored. Ping every 25 s; up to 1000 clients, then 503. Other upgrade paths get 404.
- The app reconnects with backoff (1 s up to 30 s), re-reads the snapshot on every reconnect, and while the stream is up re-reads it every 60 s (15 s without) as a resync that keeps lit windows, cracks and the last-hour record.

## Live snapshot (src/city/city.ts)
- Downtown: megafilter, Solana, `sort=h24_volume_usd_desc`, `reserve_in_usd_min=50000`, 8 pages (160 pools), every 15 min.
- Stock District: megafilter `quote_token_preset=rwa_stock`; the stock token's own price, 24h change and market cap from the simple token-price endpoint.
- New Town: pools the relay polls. Graveyard: tombstones from collapse detections, kept in `data/tombstones.json`.
- Downtown and stock pools refreshed every 2 min (one multi-pool call per 50). Shares `HOURLY_CALL_BUDGET` with the relay.
- One building per token (Downtown > Stocks > New Town, then deepest pool). Ids come from the detector, so a graduated token keeps its building and `current_pool` moves.
- New fields: `source` (`live` | `mock`), `stage`, `bonding_pct`, `migrated_to`, `price_usd`. `change_24h_pct` is `null` when the token is on the quote side of its pool (no honest number).
- A collapsed building stays (fallen) for 10 min, then only its tombstone remains.

## Check card (src/city/check.ts)
- Sources: pool data (`/onchain/networks/solana/pools/{pool}`), token info (`/tokens/{mint}/info`: mint and freeze authority, holder count, top-10 share), top holders (`/tokens/{mint}/top_holders?holders=10`), and `/insights?coin_id=` only for tokens CoinGecko lists as coins.
- `mint_authority` / `freeze_authority` are `"revoked" | "active" | "unknown"` (settles OPEN 7). CoinGecko's `"no"` means revoked. When CoinGecko does not say, the mint account is read on-chain (`authority_source: "chain"`).
- Verdict per the rules below. `label` is `Sturdy` / `Watch` / `Fragile`. `reasons` lists the most serious first. Unknown authorities give `caution`, never `pass`. Stocks are view-only (`blocked`).
- Cached 5 min per building (insights 30 min). A card built while CoinGecko was failing is not cached. 404 for an unknown building, 503 when over the credit budget with nothing cached.
- `life_expectancy` is `null` until the survival store fills it: `{ horizon_hours, observed_survival_pct, sample_size, since, basis, note }`, shown only above a minimum sample (threshold OPEN, proposal 30).

## Watch and push
- Watching a building needs no wallet or holdings. Alerts go to holders and watchers.
- Keyed by `device_id`. `wallet` is optional on `/v1/push/register`.
- Crack push payload: `kind`, `building_id`, `symbol`, `liquidity_change_pct`, `alert_id`, `crack_ts`, `sent_at`, `action: "exit"` (see `push-payload.json`).
  The app can show "alert to exit in N seconds" from `sent_at` to its own sign time.

## Rules (from the plan)
- **Crack:** reserve falls 50% or more within 15 minutes, confirmed by a remove event in `liquidity_events`.
- **Collapse:** reserve under $1k, or 90% or more removed in one event. Writes a tombstone.
- **Graduation:** if CoinGecko points to a destination pool (field name to verify), emit `graduate` and keep the building. Never crack or collapse it.
- **Check verdict:** blocked if liquidity under $10k, mint or freeze authority not revoked, or collapsed. Caution if liquidity $10k to $50k, pool age under 24h, or top-10 holders over 50%. Otherwise pass.

## OPEN (needs a team decision)
1. Stable building id plus `current_pool` (proposed here). Confirm with Seat A and Seat C.
2. Field names for graduation and the bonding-curve flag come from the proposal, not the plan. Verify with a real call.
3. Watch is keyed by `device_id`. Confirm with Seat C how push registration is called.
4. Minimum sample size before showing life expectancy.
5. ~~Exit timings~~ Yes: `POST /v1/exit/timing`, read with `GET /v1/stats/usage`.
6. ~~`/v1/block/:wallet` shape~~ Decided (Seat C): see `block.json`. Holdings from CoinGecko wallet balances + PnL, mapped to the token's deepest building; `watched` lists watched buildings not already held; `seeker` has the .skr name and Genesis Token badge. Cached 60 s per wallet.
7. ~~`null` for authorities~~ Decided: `"revoked" | "active" | "unknown"` strings.
