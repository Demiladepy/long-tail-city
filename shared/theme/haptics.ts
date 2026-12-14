// Names of Android HapticFeedbackConstants. The app maps these to calls.
export type AndroidHaptic =
  | 'CONFIRM'
  | 'REJECT'
  | 'GESTURE_THRESHOLD_ACTIVATE'
  | 'SEGMENT_FREQUENT_TICK';

// Ambient events (trades, price moves, windows lighting) are mapped to null
// on purpose: haptics are kept for the user's own actions and their own block.
export const haptics = {
  graduatedOnBlock: 'CONFIRM',
  crackOnBlock: 'REJECT',
  // The demo script's "collapses with a haptic pulse": only for a building on your own block.
  collapseOnBlock: 'REJECT',
  transactionFailed: 'REJECT',
  swipeThresholdPassed: 'GESTURE_THRESHOLD_ACTIVATE',
  timelineTick: 'SEGMENT_FREQUENT_TICK',
  ambient: null,
} as const satisfies Record<string, AndroidHaptic | null>;

export type HapticEvent = keyof typeof haptics;
