import { ColorPalette, PaletteName, palettes } from '@theme'
import { createContext, PropsWithChildren, useContext, useMemo, useState } from 'react'

interface ThemeContextValue {
  colors: ColorPalette
  paletteName: PaletteName
  setPaletteName: (name: PaletteName) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  colors: palettes.standard,
  paletteName: 'standard',
  setPaletteName: () => {},
})

// Picks the semantic palette. Gains and losses must read `colors.up` and
// `colors.down` so colour-blind mode (`cvd`) can swap them.
export function ThemeProvider({ children }: PropsWithChildren) {
  const [paletteName, setPaletteName] = useState<PaletteName>('standard')
  const value = useMemo(() => ({ colors: palettes[paletteName], paletteName, setPaletteName }), [paletteName])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  return useContext(ThemeContext)
}
