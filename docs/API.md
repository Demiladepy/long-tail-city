# Long Tail City: Backend API (aligned to the team plan, v1)

Source of truth: the project plan's API contract. Mocks in `docs/mocks/` follow it.
Seat B owns these endpoints. Changes are announced in standup and versioned under `/v1`.

## Ground rules
- The CoinGecko key stays on the server. The app never calls CoinGecko directly.
- Events state facts only. No opinions, no "scam" labels.
- Show "Data by CoinGecko API" wherever the data appears.

## Endpoints
| Method | Path | Status | Mock |
|---|---|---|---|
| GET | `/health` | built | n/a |
| GET | `/v1/city/snapshot` | mock | `snapshot.json` |
| WSS | `/v1/city/stream` | not built | `stream-events.json` |
| GET | `/v1/building/:id/check` | mock | `building-check.json` |
| GET | `/v1/block/:wallet` | mock | `block.json` |
| POST | `/v1/swap/order`, `/v1/swap/execute` | Seat C | n/a |
| POST | `/v1/flag/tx`, `/v1/flag/submit` | Seat C | n/a |
| POST | `/v1/push/register` | not built | n/a |

Building `id` is `solana:<pool_address>`. `status` is `alive`, `cracking` or `collapsed`.
Stream events: `trades`, `rise`, `crack`, `collapse`, `price`.

## Rules (from the plan)
- **Crack:** reserve falls 50% or more within 15 minutes, confirmed by a remove event in `liquidity_events`.
- **Collapse:** reserve under $1k, or 90% or more removed in one event.
- **Tombstone:** written on collapse. Lifespan = collapse time minus pool creation. Peak = peak liquidity seen.
- **Check verdict:** blocked if liquidity under $10k, mint or freeze authority not revoked, or collapsed. Caution if liquidity $10k to $50k, pool age under 24h, or top-10 holders over 50%. Otherwise pass.

## OPEN (not in the plan, needs a team decision)
1. Migration filter: a token moving pools can look like a crack. Proposal: skip the crack if the same token gained liquidity in another pool within the same window.
2. Main pool: proposal is the highest-liquidity pool when first seen.
3. `/v1/block/:wallet` shape is not specified in the plan. The mock is a proposal.
4. In the check card, does `null` mean "revoked" for mint and freeze authority?
