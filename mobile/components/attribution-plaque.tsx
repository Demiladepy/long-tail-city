import { attribution, radius } from '@theme'
import * as WebBrowser from 'expo-web-browser'
import { Pressable, StyleSheet, View } from 'react-native'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

// "Powered by CoinGecko API" on a solid Street Slate plaque, at least 10 pt, linked.
// Never placed over buildings. TODO: swap the ring for the official logo from the brand kit.
export function AttributionPlaque() {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={attribution.text}
      hitSlop={8}
      onPress={() => WebBrowser.openBrowserAsync(attribution.url)}
      style={[
        styles.plaque,
        { backgroundColor: attribution.plaque.background, borderColor: attribution.plaque.border },
      ]}
    >
      <View style={[styles.logo, { borderColor: colors.textSecondary }]} />
      <UiText variant="bodySmall">{attribution.text}</UiText>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  plaque: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  logo: {
    borderRadius: 999,
    borderWidth: 1.5,
    height: 18,
    width: 18,
  },
})
