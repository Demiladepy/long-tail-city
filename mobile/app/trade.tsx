// /trade?building_id=…&side=sell|buy[&alert_id&sent_at&test][&verdict&reason]
// Opened by the crack notification, by Your Block, and by the check card's buy button.
import { spacing } from '@theme'
import { router, useLocalSearchParams } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { TradeSheet, Verdict } from '@/features/wallet/trade-sheet'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

export default function TradeScreen() {
  const { colors } = useTheme()
  const p = useLocalSearchParams<{
    building_id?: string
    side?: string
    alert_id?: string
    sent_at?: string
    test?: string
    verdict?: string
    reason?: string
  }>()
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'))
  const side = p.side === 'buy' ? 'buy' : 'sell'
  const verdict = (['pass', 'caution', 'blocked'] as const).includes(p.verdict as Verdict)
    ? (p.verdict as Verdict)
    : undefined

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.top}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={12}
          onPress={close}
          style={styles.close}
        >
          <UiText variant="titleM" color={colors.textSecondary}>
            ✕
          </UiText>
        </Pressable>
      </View>
      {p.building_id ? (
        <TradeSheet
          buildingId={p.building_id}
          side={side}
          verdict={verdict}
          verdictReason={p.reason}
          alert={
            p.alert_id && p.sent_at ? { alert_id: p.alert_id, sent_at: p.sent_at, test: p.test === '1' } : undefined
          }
          onDone={close}
        />
      ) : (
        <UiText style={styles.pad}>No building was given.</UiText>
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  top: { alignItems: 'flex-end', paddingHorizontal: spacing[3], paddingTop: spacing[1] },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  pad: { padding: spacing[3] },
})
