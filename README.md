# Long Tail City

**Solana's long tail as a living city on your phone.** Every building is a token's main pool. Height is market cap, width is liquidity, lit windows are trades. New pools rise on the outskirts, launchpad tokens stand as scaffolding until they graduate, and when liquidity is pulled a building cracks, collapses and leaves a gravestone. Every building carries a **life expectancy** built from births and deaths we record ourselves. Watch a building, and the app is built to alert you when it cracks and open a **prepared sell** that you confirm in your wallet.

> "CoinGecko proved most memecoins die within a day. We built the life-expectancy table, and the exit."

Built for the Superteam × CoinGecko hackathon, **Seeker Mobile Apps** track. Built from **1 December 2026**.

**[▶ Watch the demo](https://youtu.be/0cywt_5cqfY)** · **[⬇ Download the APK](https://github.com/Demiladepy/long-tail-city/releases/download/v1.0.0/long-tail-city.apk)** · [Release notes](https://github.com/Demiladepy/long-tail-city/releases/tag/v1.0.0) · [Live backend](https://long-tail-city-api.fly.dev/health)

| Downtown | New Town | Check card | Graveyard |
|---|---|---|---|
| <img src="docs/screenshots/downtown.jpg" width="200" alt="Downtown: towers with lit windows"> | <img src="docs/screenshots/new-town.jpg" width="200" alt="New Town: launchpad tokens as scaffolding"> | <img src="docs/screenshots/check-card.jpg" width="200" alt="Check card: life expectancy, verdict and facts"> | <img src="docs/screenshots/graveyard.jpg" width="200" alt="Graveyard: a selected gravestone with its transaction button"> |

*Live data on 15 December 2026, captured from the app's web preview at phone size.*

## Try it

1. Download the APK on an arm64 Android phone (Seeker included) and open it. Allow installs from your browser if Android asks.
2. Explore. No wallet or funds are needed: tap a building, open its **Check card**, visit the **Graveyard**.
3. With a wallet connected, **Plant your flag** signs a devnet transaction that we sponsor.

This build cannot receive push alerts: the Firebase file they need is not in it. The alert code is in the repo.

## What it does

| | |
|---|---|
| **The city** | Downtown (the most traded Solana pools), Stock District (tokenized stocks, view-only), New Town (new pools and launchpads), Graveyard |
| **Events** | rise → scaffolding → graduation (beacon) · crack → collapse → gravestone, animated, live over a WebSocket |
| **Check card** | liquidity, pool age, trades, mint and freeze authority, top holders, CoinGecko's "why it moved", a verdict with reasons, life expectancy |
| **Buy** | mainnet via Jupiter, **gated**: Fragile buildings can't be bought (enforced on the server too) |
| **Your Block** | your holdings (CoinGecko wallet balances + PnL) and watched buildings, Seeker ID name, Genesis rooftop |
| **Alerts** (not active in the 1.0.0 APK) | a held or watched building cracks → push alert → "Review and sell" opens the prepared sell → swipe → Seed Vault |
| **For judges with no funds** | Watch any building (no wallet needed), "Send a test alert" (labelled as a test), and **Plant your flag**: a devnet sign we sponsor |
| **Obituary** | a daily 1200×675 card of yesterday's gravestones, for X and the Graveyard |

## Run it

### App (Android)
```bash
cd mobile
npm install
cp .env.example .env          # EXPO_PUBLIC_API_URL=https://long-tail-city-api.fly.dev (or leave empty for demo mode)
npx expo run:android          # a dev build; signing needs the installed app, not Expo Go
```
Demo mode (no `EXPO_PUBLIC_API_URL`) runs on the contract mocks and replays rise → crack → collapse → graduation every few seconds. It is labelled "Demo data" on screen.

Scaffolded from the official Solana Mobile template **`expo-kit-minimal`** (`npx solana-mobile@latest create`). Native Expo / React Native; the city is drawn with Skia, not a WebView.

### Backend
```bash
cd backend
npm install
cp ../.env.example .env       # COINGECKO_API_KEY, JUPITER_API_KEY, MAINNET_RPC_URL, EXPO_ACCESS_TOKEN …
npm run dev                   # http://localhost:3000
npm test                      # all suites
```
Deployed on Fly.io from the root `Dockerfile` and `fly.toml`. See [backend/README.md](backend/README.md) for every endpoint, setting and the deploy.

**Keys never ship in the app.** Every CoinGecko and Jupiter call goes through our backend; the repo has `.env.example` only, and CI runs a full-history secret scan (gitleaks) on every PR.

## How CoinGecko API is used

All calls are server-side (`x-cg-pro-api-key`), counted by a credits guard that sheds work at the hourly budget (`backend/src/coingecko.ts`).

| Data | Endpoint / channel | File |
|---|---|---|
| New tokens, launchpad graduations (births, scaffolding → beacon) | WebSocket `wss://stream.coingecko.com/v1`, `OnchainNewToken` channel | `backend/src/relay.ts`, `backend/src/relay-core.ts` |
| New pools (New Town, births) | `/onchain/networks/solana/new_pools` | `backend/src/relay-core.ts` |
| Pool reserves for cracks and collapses (polled) | `/onchain/networks/solana/pools/multi/{addresses}` | `backend/src/relay-core.ts`, `backend/src/detector.ts` |
| Crack confirmation (who removed liquidity, tx) | `/onchain/networks/solana/pools/{pool}/liquidity_events?kind=remove` | `backend/src/relay-core.ts` |
| Downtown and the Stock District | `/onchain/pools/megafilter` (`sort=h24_volume_usd_desc`, pools over $50k; `quote_token_preset=rwa_stock`) | `backend/src/city/city.ts` |
| Live numbers for every building (price, liquidity, 5-min trades) | `/onchain/networks/solana/pools/multi/{addresses}` | `backend/src/city/city.ts` |
| Stock prices, 24h change, market cap | `/onchain/simple/networks/solana/token_price/{mints}` | `backend/src/city/city.ts` |
| Check card: pool facts, 24h trades and traders | `/onchain/networks/solana/pools/{pool}?include=base_token` | `backend/src/city/check.ts` |
| Check card: mint/freeze authority, holder count, top-10 share | `/onchain/networks/solana/tokens/{mint}/info` | `backend/src/city/check.ts` |
| Check card: top holders | `/onchain/networks/solana/tokens/{mint}/top_holders` | `backend/src/city/check.ts` |
| Check card: "why it moved" | `/insights?coin_id=` | `backend/src/city/check.ts` |
| Your Block holdings | `/onchain/wallets/{address}/balances?networks=solana` | `backend/src/wallet/block.ts` |
| Your Block profit and loss | `/onchain/wallets/{address}/pnl?networks=solana` | `backend/src/wallet/block.ts` |
| Bonding curve and graduation (scaffolding, migration) | pool attributes `graduation_percentage`, `migrated_destination_pool_address` | `backend/src/adapter.ts`, `backend/src/detector.ts` |

"Powered by CoinGecko API", with CoinGecko's official symbol from its brand kit (unmodified) and linked to coingecko.com/en/api, sits on a solid plaque on the city HUD, check card, Your Block, the sell sheet and the obituary card (`mobile/components/attribution-plaque.tsx`).

## How Solana Mobile is used

| Feature | File |
|---|---|
| **Seeker Connect + Mobile Wallet Adapter**: connect, restore, sign | `mobile/components/seeker-wallet-provider.tsx` |
| **Sign flows**: the gated buy and the notification sell (Jupiter V2 `/order` → sign → `/execute`), with measured submit-to-finalized time | `mobile/features/wallet/trade-sheet.tsx`, `backend/src/wallet/swap.ts` |
| **Seed Vault**: the final confirmation of every swap; the UI says so before the swipe | `mobile/features/wallet/trade-sheet.tsx`, `mobile/features/wallet/swipe-to-confirm.tsx` |
| **Plant your flag**: a devnet memo transaction we sponsor, so a judge with an empty wallet can sign | `mobile/features/wallet/flag-button.tsx`, `backend/src/wallet/flag.ts` |
| **Seeker ID** (`.skr` name) and **Genesis Token** rooftop badge | `backend/src/wallet/seeker.ts` (`@solana-mobile/skr-domain`, `@solana-mobile/skr-genesis-token`), `mobile/app/block.tsx` |
| **Android notifications**: "Building alerts" channel, "Review and sell" / "Mute this building" actions; a tap flies the city to the building, then opens the prepared sell | `mobile/features/wallet/notifications.ts`, `backend/src/wallet/push.ts` |
| **Haptics**: crack and collapse on your own block (reject), graduation (confirm); the rest of the city is silent | `mobile/features/city/city-motion.ts`, `shared/theme/haptics.ts` |

## Life expectancy: the method

- **What it is:** a statistic about similar pools, never a countdown and never a prediction about one token. It always shows its basis and sample size, e.g. *"31% of similar tokens survived 24 hours. Pools like this lived a median of 9h. Based on 2,140 similar pools seen since 10 Dec (new Solana pools, liquidity $10k–$50k at birth)."*
- **Data:** our own survival store (`backend/src/city/survival.ts`). A **birth** is a new pool the relay sees (created in the last day); a **death** is a confirmed collapse. **A graduation is never a death.**
- **Cohorts:** liquidity at birth (under $10k, $10k–$50k, $50k–$250k, over $250k). Below **200 pools** in a cohort we show the wider cohort (all new pools) and its size; below that, nothing.
- **Censoring:** pools still alive count as censored at their current age (Kaplan–Meier), so young pools don't skew the number. If too few pools have been followed for 24 hours, we use a shorter horizon (6h, then 1h) and say so.
- **New tokens only:** the record holds pools we have seen since birth, so tokens older than 48 hours show no number.
- **Track record:** "Of pools we put under 20%, X% died within 24 hours" appears only after **100+** of those calls have resolved.

## Event wording: facts, not labels

We show the measurement and the transaction, and the user decides: *"Liquidity −62% in 4 min"* plus the transaction link. We never use "rug", "scam", "fraud" or "honeypot". A migrated pool **graduates**; its liquidity leaving is never shown as a crack. Token names are untrusted text: shown, never interpreted.

**Not financial advice.** The check card's verdict (Sturdy / Watch / Fragile) applies Long Tail City's published rules (liquidity, pool age, mint and freeze authority, holder concentration). It says so on every card.

## How we differ

| Project | What it is | How Long Tail City differs |
|---|---|---|
| Heliopolis | Solana *wallets* as a 3D city; swaps drive cars | We map *tokens and pools* over their whole life (birth → graduation → crack → death), on a phone, with watch, alerts and a gated buy and sell |
| DeepMarket | ~200 assets as a 3D ocean, Binance data | Not Solana, not the on-chain long tail, no action |
| CoinGecko's Three.js tutorial | A teaching example of 3D market visualisation | Proof the format works; we add life cycles, gravestones, life expectancy and the exit |

## Usage

From `/v1/stats/usage` on 16 December 2026, 00:03 UTC: 2 buildings watched and 3 devnet flags planted, including our own test. No alerts sent. These are small numbers because the first installable APK was published on 15 December.

On 15 December UTC, its first full day on live data, the city recorded **56 collapses** (`/v1/obituary/today`).

## Built with

| Layer | What we used |
|---|---|
| **Data** | CoinGecko API: on-chain REST endpoints, the `OnchainNewToken` WebSocket and Insights |
| **Solana** | Solana Mobile's `expo-kit-minimal` template, Mobile Wallet Adapter, Seeker Connect (`@solana-mobile/seeker-connect-react-native`), `@wallet-ui/react-native-kit`, `@solana/kit`, the Memo and System programs, `skr-domain`, `skr-genesis-token` |
| **Swaps** | Jupiter Swap API V2 (`/order`, `/execute`) |
| **App** | Expo SDK 58, React Native 0.88, React 19, Expo Router, TypeScript |
| **City graphics** | React Native Skia, Reanimated, Worklets, Gesture Handler |
| **App data** | TanStack Query, AsyncStorage (the last city opens straight away), WebSocket stream |
| **Alerts and feel** | Expo Notifications, Expo Haptics |
| **Backend** | Node.js, Fastify 5, `ws`, TypeScript, `resvg` (obituary images) |
| **Type** | Instrument Serif, IBM Plex Sans, IBM Plex Mono |
| **Hosting and builds** | Fly.io, Docker, EAS Build, GitHub Actions, GitHub Releases |
| **Quality** | Vitest, `tsx` test suites, ESLint, Prettier, gitleaks, GitGuardian |
| **AI assistance** | Claude Code, for code, tests and docs |

## Known limits

What the city hides, samples or cannot know is written down in [docs/LIMITS.md](docs/LIMITS.md): the rules that filter out implausible pools, what each district covers, and where the data can be late or missing.

## Repo map..

```
mobile/    Expo app: city (Skia), check card, wallet, alerts         → mobile/README.md
backend/   Fastify: relay, city, check, survival, obituary, wallet  → backend/README.md
shared/    design tokens (colours, type, motion, haptics)
docs/      API contract (API.md), known limits (LIMITS.md), screenshots, mock JSON
```
