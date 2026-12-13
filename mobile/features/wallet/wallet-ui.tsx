// Small building blocks shared by the wallet screens. Values from shared/theme only.
import { minTouchTarget, palette, radius, spacing } from '@theme'
import { PropsWithChildren } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View, ViewStyle } from 'react-native'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

export function WalletButton({
  label,
  onPress,
  busy,
  disabled,
  tone = 'primary',
  accessibilityHint,
  style,
}: {
  label: string
  onPress: () => void
  busy?: boolean
  disabled?: boolean
  tone?: 'primary' | 'quiet' | 'danger'
  accessibilityHint?: string
  style?: ViewStyle
}) {
  const { colors } = useTheme()
  const bg = tone === 'primary' ? palette.sodium : tone === 'danger' ? colors.alert : colors.surface
  const fg = tone === 'quiet' ? colors.textPrimary : palette.skyInk
  const off = disabled || busy
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      accessibilityHint={accessibilityHint}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: colors.border, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <UiText variant="titleM" color={fg}>
          {label}
        </UiText>
      )}
    </Pressable>
  )
}

export function Row({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  const { colors } = useTheme()
  return (
    <View style={styles.row}>
      <UiText variant="bodySmall" color={colors.textSecondary}>
        {label}
      </UiText>
      <UiText variant="numberM" color={valueColor} style={styles.rowValue}>
        {value}
      </UiText>
    </View>
  )
}

export function Card({ children, style }: PropsWithChildren<{ style?: ViewStyle }>) {
  const { colors } = useTheme()
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      {children}
    </View>
  )
}

export function Notice({ tone = 'info', text }: { tone?: 'info' | 'error' | 'ok'; text: string }) {
  const { colors } = useTheme()
  const c = tone === 'error' ? colors.alert : tone === 'ok' ? colors.up : colors.textSecondary
  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { borderColor: c }]}>
      <UiText variant="bodySmall" color={c}>
        {text}
      </UiText>
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: minTouchTarget + 4,
    paddingHorizontal: spacing[3],
  },
  row: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing[0] },
  rowValue: { flexShrink: 1, marginLeft: spacing[2], textAlign: 'right' },
  card: { borderRadius: radius.xl, borderWidth: 1, gap: spacing[1], padding: spacing[3] },
  notice: { borderLeftWidth: 3, paddingHorizontal: spacing[2], paddingVertical: spacing[1] },
})
