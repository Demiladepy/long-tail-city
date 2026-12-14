# Long Tail City backend

Fastify + `ws` on Node 22. It holds every key (CoinGecko, Jupiter), builds the city, detects events, keeps the survival store, and sends alerts. The app never talks to CoinGecko or Jupiter directly.

Live: **https://long-tail-city-api.fly.dev** (`/health`). Contract and mocks: [`docs/API.md`](../docs/API.md), [`docs/mocks/`](../docs/mocks).

## Run

```bash
npm install
cp ../.env.example .env      # fill COINGECKO_API_KEY to go live; empty = mock data, labelled as mock
npm run dev                  # http://localhost:3000, restarts on change
npm test                     # every suite (detector, graduation, adapter, relay, dust, curve,
                             # wallet, block, city, stream, check, survival, obituary)
npx tsc --noEmit             # types
npx tsx src/load-test.ts ws://localhost:3000/v1/city/stream 20 30   # stream load test
```

Without `COINGECKO_API_KEY` every data endpoint answers with the contract mocks and says `source: "mock"`. The stream sends `hello` with `source: "mock"` and no events. Nothing mock is ever presented as live.

## Endpoints

| Method | Path | What |
|---|---|---|
| GET | `/health` | `{ ok, callsThisHour }` |
| GET | `/v1/city/snapshot` | the whole city (buildings by district, gravestones), cached 5 s |
| WSS | `/v1/city/stream` | `hello`, then `rise`, `crack`, `collapse`, `graduate`, `trades`, `price` |
| GET | `/v1/building/:id/check` | the check card: facts, verdict and reasons, top holders, insight, life expectancy |
| GET | `/v1/tombstones?since=` | gravestones after a time (default: last 24 h) |
| GET | `/v1/obituary/today` | yesterday's (UTC) obituary facts and `image_url` |
| GET | `/v1/obituary/today.png` | the 1200×675 obituary card |
| GET | `/v1/block/:wallet?device_id=` · `/v1/block?device_id=` | Your Block: holdings, PnL, Seeker ID, Genesis, watched buildings |
| POST / DELETE | `/v1/watch` · GET `/v1/watch/:device_id` | watch a building (no wallet needed) |
| POST | `/v1/push/register`, `/v1/push/mute`, `/v1/push/test` | alerts (the test alert is labelled as a test) |
| POST | `/v1/swap/order`, `/v1/swap/execute` | Jupiter Swap V2 proxy; **buys are gated** by the check card |
| POST | `/v1/flag/tx`, `/v1/flag/submit` | "Plant your flag": a devnet memo we sponsor |
| POST | `/v1/exit/timing` · GET `/v1/stats/usage` | measured alert-to-exit times; counts only |
| GET | `/debug/*?token=` | operator views (relay, city, credits). 404 without `DEBUG_TOKEN` |

### The buy gate
A swap is a **buy** when SOL, USDC or USDT goes in and any other token comes out: decided by the mints, never by a `side` field. A buy needs a live check card verdict for that token's own building: Fragile → 403, not in the city → 403, can't be checked → 503, no live data → no buys. **Sells are never blocked.** (`src/wallet/swap.ts`)

## Settings

| Variable | Default | What |
|---|---|---|
| `COINGECKO_API_KEY` | none | goes live with it; mock without |
| `RELAY_ENABLED` | `false` (Fly: `true`) | the event relay (WebSocket + polling) |
| `CITY_ENABLED` | `true` | Downtown, Stock District and live numbers |
| `HOURLY_CALL_BUDGET` | `1500` | CoinGecko calls per hour, shared by relay, city and check card; work is shed past it |
| `POLL_MS`, `MAX_POOLS`, `DOWNTOWN_PAGES` | `30000`, `150`, `5` | relay poll interval, pools watched, Downtown pages (20 pools each) |
| `JUPITER_API_KEY` | none | Jupiter Swap V2; without it Jupiter rate-limits hard |
| `MAINNET_RPC_URL` | public mainnet | authorities, `.skr` names, finality timing. Use a paid RPC in production |
| `DEVNET_RPC_URL` | public devnet | the flag |
| `FLAG_FEE_PAYER_SECRET` | generated in `data/` | the flag sponsor (64-byte JSON array). Fund it on devnet |
| `EXPO_ACCESS_TOKEN` | none | Expo push, if push security is on |
| `DEBUG_TOKEN` | none | unlocks `/debug/*`; unset = debug routes off |

## Data on disk (`data/`, a Fly volume)
`wallet.json` (watches, push tokens, mutes, timings) · `tombstones.json` · `survival.json` (births and deaths for life expectancy) · `flag-fee-payer.json` · `events-YYYY-MM-DD.jsonl` (the recorder: every real event, for tests and the video). On first start an empty survival store **seeds itself from any `events-*.jsonl` files** in `data/`, so recordings made elsewhere can be dropped in.

## Life expectancy
`src/city/survival.ts`. Births are new pools the relay sees (created in the last day); deaths are confirmed collapses; graduations are not deaths. Kaplan–Meier survival per liquidity-at-birth cohort, pools still alive counted as censored. Shown only with 200+ pools in the cohort (else the wider cohort, else nothing), at 24 h, or 6 h / 1 h while too few pools have been followed that long. The track record appears after 100+ resolved calls. Always "a statistic, not a prediction".

## Deploy (Fly.io)
```bash
fly deploy --app long-tail-city-api --ha=false --remote-only     # from the repo root
fly secrets set --app long-tail-city-api COINGECKO_API_KEY=... JUPITER_API_KEY=... MAINNET_RPC_URL=... EXPO_ACCESS_TOKEN=...
fly logs --app long-tail-city-api
```
One always-on machine in London (state is in memory and on the volume), restart policy `always`, health check on `/health` every 30 s. Built from the root `Dockerfile`.

## Operations
- **Credits:** every CoinGecko call is counted (`src/coingecko.ts`); `/health` shows the hour's count. At `HOURLY_CALL_BUDGET` the city and check card stop calling and serve what they have. For 16–22 Dec (judging), set the budget to the key's monthly limit ÷ (31 × 24), minus a 20% margin.
- **Uptime:** point any monitor at `/health` (200 and `ok: true`).
- **Logs:** `fly logs`; Fly keeps recent logs only, so ship them out if longer retention is needed.
- **Load:** `src/load-test.ts` (see Run). Each stream client costs one diff broadcast per 5 s; the hub caps at 1,000 clients.
- **Secrets:** none in the repo; CI runs gitleaks over the full history on every PR (`.github/workflows/ci.yml`, `.gitleaks.toml`).

## Rules this code keeps
Facts, not labels: never "rug", "scam", "fraud", "honeypot". A migrated pool graduates, never cracks. Token names are untrusted text. "Powered by CoinGecko API" on every data response and card. Test alerts and simulations are labelled.
