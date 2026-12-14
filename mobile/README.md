# Long Tail City: Android app

Expo / React Native app (Seat A), scaffolded from the official Solana Mobile template
`expo-kit-minimal` (`npx solana-mobile@latest create`). The city is drawn in 2.5D with
React Native Skia, following the art direction board (Sodium Night).

## Run it without Android Studio

No emulator or Android SDK is needed for day-to-day work.

```bash
npm install
npm run go    # Expo Go: scan the QR code with the Expo Go app on an Android phone
npm run web   # browser preview at http://localhost:8081
```

Expo Go and the browser can't load the native wallet modules (Seeker Connect, quick-crypto),
so the wallet is skipped there (`constants/runtime.ts`). Everything else runs.

To get an installable APK, including the wallet, build in Expo's cloud (free account):

```bash
npx eas-cli login
npx eas-cli build -p android --profile preview      # APK to install and share
npx eas-cli build -p android --profile development  # dev client, then `npm run dev`
```

## Data

- With no `EXPO_PUBLIC_API_URL`, the app runs on the contract mocks in `../docs/mocks` plus
  demo filler buildings (`features/city/demo-city.ts`). It replays `stream-events.json` and
  sends a few demo trades so windows light up. The footer says "Demo data".
- With `EXPO_PUBLIC_API_URL=http://<backend>:3000` in `mobile/.env`, it reads the snapshot and
  follows `/v1/city/stream` (snapshot every 60 s as a resync while the stream is up, 15 s without).
- The `preview` and `production` EAS builds use the deployed backend,
  `https://long-tail-city-api.fly.dev` (set in `eas.json`). Until the server has a CoinGecko key
  it serves the mocks marked as such, and the footer says "Mock data".

## Layout

- `app/`: routes (expo-router). `index.tsx` is the city.
- `features/city/`: the city.
  - `city-types.ts`: types for the v1 contract.
  - `city-events.ts`: applies stream events to the city state. Pure.
  - `building-state.ts`: backend status to the 7 silhouettes, light level, callout facts.
  - `city-layout.ts`: isometric geometry, hit-testing.
  - `city-painter.ts`: Skia drawing for every silhouette and district.
  - `city-scene.tsx`, `city-screen.tsx`: the components.
  - `market-hours.ts`: Stock District goes dark outside US market hours.
- `theme/`: palette provider (standard and colour-blind), fonts, `UiText`, haptics. Tokens come
  from `../shared/theme` (`@theme`) and are never copied.
- `components/attribution-plaque.tsx`: the CoinGecko credit. Required wherever data appears.

## Checks

```bash
npm run typecheck
npm run lint
npm run test
```
