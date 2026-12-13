import { AndroidHaptic, HapticEvent, haptics } from '@theme'
import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'

// expo-haptics has no GESTURE_THRESHOLD_ACTIVATE, so swipe-to-sell uses
// GESTURE_START, the closest constant it exposes.
const androidHaptics: Record<AndroidHaptic, Haptics.AndroidHaptics> = {
  CONFIRM: Haptics.AndroidHaptics.Confirm,
  REJECT: Haptics.AndroidHaptics.Reject,
  GESTURE_THRESHOLD_ACTIVATE: Haptics.AndroidHaptics.Gesture_Start,
  SEGMENT_FREQUENT_TICK: Haptics.AndroidHaptics.Segment_Frequent_Tick,
}

// Plays the haptic for an event. Ambient city events map to null and never buzz.
export function playHaptic(event: HapticEvent) {
  const constant = haptics[event]
  if (constant == null || Platform.OS !== 'android') return
  Haptics.performAndroidHapticsAsync(androidHaptics[constant]).catch(() => {})
}
