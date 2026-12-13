import { buildingFaces, palette, standard } from './colors';
import type { HapticEvent } from './haptics';
import type { MotionKey } from './motion';

// The backend's `status` is only alive | cracking | collapsed. The app derives
// the other states: scaffolding and graduated from bonding curve and migration
// data, lit from `trades` events on the stream, tombstone after a collapse.
export type BuildingState =
  | 'scaffolding'
  | 'alive'
  | 'lit'
  | 'cracking'
  | 'collapsed'
  | 'tombstone'
  | 'graduated';

export type BuildingStateToken = {
  readonly faces: { readonly left: string; readonly right: string; readonly top: string };
  readonly window: string;
  readonly accent: string | null;
  readonly windowsCanLight: boolean;
  readonly motion: MotionKey | null;
  readonly haptic: HapticEvent | null;
};

const standardFaces = {
  left: buildingFaces.left,
  right: buildingFaces.right,
  top: buildingFaces.top,
} as const;

const stoneFaces = {
  left: palette.granite,
  right: palette.granite,
  top: palette.granite,
} as const;

export const buildingStates = {
  scaffolding: {
    faces: standardFaces,
    window: buildingFaces.windowDark,
    accent: palette.fog,
    windowsCanLight: false,
    motion: null,
    haptic: null,
  },
  alive: {
    faces: standardFaces,
    window: buildingFaces.windowDim,
    accent: null,
    windowsCanLight: true,
    motion: null,
    haptic: null,
  },
  lit: {
    faces: standardFaces,
    window: palette.sodium,
    accent: null,
    windowsCanLight: true,
    motion: 'windowFadeMs',
    haptic: null,
  },
  // Accent reads the alert token, not a raw colour, so it is the same in both palettes.
  cracking: {
    faces: standardFaces,
    window: buildingFaces.windowDim,
    accent: standard.alert,
    windowsCanLight: true,
    motion: 'crackLeanDeg',
    haptic: 'crackOnBlock',
  },
  collapsed: {
    faces: standardFaces,
    window: buildingFaces.windowDark,
    accent: null,
    windowsCanLight: false,
    motion: 'collapseMs',
    haptic: null,
  },
  tombstone: {
    faces: stoneFaces,
    window: buildingFaces.windowDark,
    accent: palette.moss,
    windowsCanLight: false,
    motion: 'collapseStillnessMs',
    haptic: null,
  },
  graduated: {
    faces: standardFaces,
    window: buildingFaces.windowDim,
    accent: palette.brass,
    windowsCanLight: true,
    motion: 'graduationMs',
    haptic: 'graduatedOnBlock',
  },
} as const satisfies Record<BuildingState, BuildingStateToken>;
