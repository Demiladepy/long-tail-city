// Values from the "Sodium Night" art direction board.

export const palette = {
  skyInk: '#0B1020',
  streetSlate: '#161C2E',
  concrete: '#2A3247',
  fog: '#8A93A8',
  paper: '#EDE6D6',
  sodium: '#FFB547',
  brass: '#C9A66B',
  solanaGreen: '#14F195',
  solanaPurple: '#9945FF',
  signalCoral: '#FF5A4E',
  moss: '#4E5A4C',
  granite: '#9AA0A6',
} as const;

export const buildingFaces = {
  // Lifted from the art board's values: on a phone outdoors the originals sank into the sky.
  left: '#3D4A6B',
  right: '#2B3552',
  top: '#5A6A94',
  windowDim: '#6A7AA6',
  windowDark: '#1A2032',
} as const;

export type SemanticColor =
  | 'background'
  | 'surface'
  | 'border'
  | 'textPrimary'
  | 'textSecondary'
  | 'focus'
  | 'alert'
  | 'up'
  | 'down';

export type ColorPalette = Readonly<Record<SemanticColor, string>>;

// Gains and losses must only ever read `up` and `down` from one of these
// palettes, never a raw colour, so the CVD palette can swap them.
export const standard = {
  background: palette.skyInk,
  surface: palette.streetSlate,
  border: palette.concrete,
  textPrimary: palette.paper,
  textSecondary: palette.fog,
  focus: palette.sodium,
  alert: palette.signalCoral,
  up: palette.solanaGreen,
  down: palette.signalCoral,
} as const satisfies ColorPalette;

export const cvd = {
  ...standard,
  up: '#4EA8FF',
  down: '#FF9F1C',
} as const satisfies ColorPalette;

export const palettes = { standard, cvd } as const;

export type PaletteName = keyof typeof palettes;
