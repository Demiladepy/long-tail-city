export * from './colors';
export * from './typography';
export * from './spacing';
export * from './motion';
export * from './haptics';
export * from './buildingStates';
export * from './attribution';

import { buildingFaces, palette, palettes } from './colors';
import { fontFamilies, textStyles } from './typography';
import { minTouchTarget, radius, spacing } from './spacing';
import { motion } from './motion';
import { haptics } from './haptics';
import { buildingStates } from './buildingStates';
import { attribution } from './attribution';

// Everything in one object. tokens.json is written from this.
export const tokens = {
  palette,
  buildingFaces,
  palettes,
  fontFamilies,
  textStyles,
  spacing,
  radius,
  minTouchTarget,
  motion,
  haptics,
  buildingStates,
  attribution,
} as const;
