// Everything eases out. No spring, bounce or overshoot anywhere.
export const motion = {
  windowFadeMs: 20000,
  graduationMs: 500,
  collapseMs: 800,
  collapseStillnessMs: 3000,
  crackLeanDeg: 1.5,
  easing: 'ease-out',
  bounce: false,
  overshoot: false,
} as const;

export type MotionKey = 'windowFadeMs' | 'graduationMs' | 'collapseMs' | 'collapseStillnessMs' | 'crackLeanDeg';
