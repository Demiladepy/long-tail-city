# Theme tokens (Sodium Night)

Plain TypeScript with no dependencies. Import everything from `index.ts`.

- `colors.ts`: raw palette, building faces, and the `standard` and `cvd` semantic palettes.
- `typography.ts`: font family names, the Expo Google Fonts packages to install, and the type scale.
- `spacing.ts`: spacing steps, corner radii and the 44px minimum touch target.
- `motion.ts`: durations, crack lean and easing (ease-out, no bounce or overshoot).
- `haptics.ts`: which Android haptic constant each event uses. Ambient events use none.
- `buildingStates.ts`: colours, window lighting, motion and haptic keys for each building state.
- `attribution.ts`: the CoinGecko credit text, link and plaque colours.
- `tokens.json`: the same values for use outside TypeScript. Regenerate with `npm run tokens`.

One colour, one job: each semantic token means one thing, and screens read those tokens instead of raw palette values. Gains and losses only ever use `up` and `down`, so the `cvd` palette (blue up, orange down) can replace them for colour vision deficiency.

When the app lands it adds font loading, a ThemeProvider that picks the palette, and the haptics calls.
