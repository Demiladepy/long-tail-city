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
| Method | Path | Status | Mock |
|---|---|---|---|
| GET | `/health` | built | n/a |
| GET | `/v1/city/snapshot` | mock | `snapshot.json` |
| WSS | `/v1/city/stream` | not built | `stream-events.json` |
| GET | `/v1/building/:id/check` | mock | `building-check.json` |
| GET | `/v1/block/:wallet?device_id=`, `/v1/block?device_id=` | built (Seat C) | `block.json` |
| POST | `/v1/watch` | built (Seat C) | `watch.json` |
| DELETE | `/v1/watch` | built (Seat C) | `watch.json` |
| GET | `/v1/watch/:device_id` | built (Seat C) | `watch.json` |
| POST | `/v1/push/register` | built (Seat C) | `watch.json` |
| GET | `/v1/tombstones?since=` | not built | `tombstones.json` |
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

## Check card
Adds `life_expectancy`: `{ horizon_hours, observed_survival_pct, sample_size, since, basis, note }`.
It is `null` when we do not have enough similar tokens yet (threshold OPEN, proposal 30).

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
7. In the check card, does `null` mean "revoked" for mint and freeze authority?
