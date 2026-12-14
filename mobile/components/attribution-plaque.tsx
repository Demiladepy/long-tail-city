import { attribution, radius } from '@theme'
import * as WebBrowser from 'expo-web-browser'
import { Image } from 'expo-image'
import { Pressable, StyleSheet } from 'react-native'
import cgSymbol from '@/assets/brand/coingecko-symbol.png'
import { UiText } from '@/theme/ui-text'

// "Powered by CoinGecko API" on a solid Street Slate plaque, at least 10 pt, linked.
// Never placed over buildings. The logo is CoinGecko's official symbol, unmodified, from the
// brand kit (assets/brand/README.txt).
export function AttributionPlaque() {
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
      <Image source={cgSymbol} style={styles.logo} contentFit="contain" accessibilityIgnoresInvertColors />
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
    height: 20,
    width: 20,
  },
})
