// Swipe to confirm, then the wallet (Seed Vault on Seeker) asks for its own confirmation.
// Screen readers get a plain "activate" action instead of a swipe.
import { minTouchTarget, palette, radius } from '@theme'
import { useState } from 'react'
import { LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { playHaptic } from '@/theme/haptics'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

const KNOB = 52
const THRESHOLD = 0.85

export function SwipeToConfirm({
  label,
  disabled,
  onConfirm,
}: {
  label: string
  disabled?: boolean
  onConfirm: () => void
}) {
  const { colors } = useTheme()
  const [width, setWidth] = useState(0)
  const x = useSharedValue(0)
  const passed = useSharedValue(false)
  const max = Math.max(0, width - KNOB - 8)

  const fire = () => onConfirm()
  const tick = () => playHaptic('swipeThresholdPassed')

  const pan = usePanGesture({
    enabled: !disabled && max > 0,
    onUpdate: (e) => {
      'worklet'
      if (!('translationX' in e)) return
      const next = Math.min(max, Math.max(0, e.translationX))
      x.set(next)
      const over = next >= max * THRESHOLD
      if (over && !passed.get()) scheduleOnRN(tick)
      passed.set(over)
    },
    onDeactivate: () => {
      'worklet'
      if (passed.get()) {
        x.set(withTiming(max, { duration: 120 }))
        scheduleOnRN(fire)
      } else {
        x.set(withSpring(0))
      }
      passed.set(false)
    },
  })

  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }))
  const fillStyle = useAnimatedStyle(() => ({ width: x.get() + KNOB }))

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityHint="Swipe right to confirm, or use the activate action. Your wallet asks you to confirm again."
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'activate', label }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate' && !disabled) onConfirm()
      }}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[
        styles.track,
        { backgroundColor: colors.surface, borderColor: colors.border, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Animated.View style={[styles.fill, fillStyle]} />
      <UiText variant="titleM" color={colors.textSecondary} style={styles.label}>
        {label}
      </UiText>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.knob, knobStyle]}>
          <UiText variant="titleM" color={palette.skyInk}>
            →
          </UiText>
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

/** Puts the swipe back at the start, e.g. after the wallet declined. */
export function useSwipeKey() {
  const [key, setKey] = useState(0)
  return [key, () => setKey((k) => k + 1)] as const
}

const styles = StyleSheet.create({
  track: {
    borderRadius: radius.pill,
    borderWidth: 1,
    height: Math.max(minTouchTarget, KNOB + 8),
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 4,
  },
  fill: {
    backgroundColor: palette.sodium,
    borderRadius: radius.pill,
    bottom: 4,
    left: 4,
    opacity: 0.18,
    position: 'absolute',
    top: 4,
  },
  label: { position: 'absolute', alignSelf: 'center' },
  knob: {
    alignItems: 'center',
    backgroundColor: palette.sodium,
    borderRadius: radius.pill,
    height: KNOB,
    justifyContent: 'center',
    width: KNOB,
  },
})
