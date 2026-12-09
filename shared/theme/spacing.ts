export const spacing = [4, 8, 12, 16, 20, 24, 32, 40, 56, 72] as const;

export type Spacing = (typeof spacing)[number];

export const radius = {
  sm: 4,
  md: 6,
  lg: 8,
  xl: 10,
  sheet: 18,
  pill: 999,
} as const;

export type RadiusName = keyof typeof radius;

export const minTouchTarget = 44;
