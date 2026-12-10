import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web'

// Web: Skia runs on CanvasKit (WASM), which must finish loading before any screen
// imports Skia. `npm run web` copies canvaskit.wasm into public/ first.
export function start() {
  LoadSkiaWeb({ locateFile: (file) => `/${file}` }).then(() => {
    require('expo-router/entry')
  })
}
