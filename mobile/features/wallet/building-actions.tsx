// Wallet actions for the selected building: Watch, Buy (gated), Plant your flag.
// Self-contained so Seat A can move it into the check card as is.
import { spacing } from '@theme'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { API_URL } from '@/features/city/city-data'
import type { Building } from '@/features/city/city-types'
import { FlagButton } from './flag-button'
import type { Verdict } from './trade-sheet'
import { WatchButton } from './watch-button'
import { WalletButton } from './wallet-ui'

export function BuildingActions({
  building,
  verdict: verdictProp,
  verdictReason: reasonProp,
  mock: mockProp,
}: {
  building: Pick<Building, 'id' | 'symbol' | 'status'>
  /** From GET /v1/building/:id/check. Unknown until the card loads: buy stays off until then. */
  verdict?: Verdict
  verdictReason?: string
  /** True when the card is mock data: no real verdict, so no buy. */
  mock?: boolean
}) {
  const { colors } = useTheme()
  // The check card's verdict, unless the card already passed it in.
  const check = useQuery({
    queryKey: ['building-check', building.id],
    enabled: Boolean(API_URL) && verdictProp == null,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch(`${API_URL}/v1/building/${encodeURIComponent(building.id)}/check`)
      if (!res.ok) throw new Error(`Check failed (${res.status})`)
      return (await res.json()) as { verdict?: Verdict; reasons?: string[]; source?: 'live' | 'mock' }
    },
  })
  // A mock card's "pass" is not a verdict: Buy stays off until the data is live.
  const mock = mockProp ?? (!API_URL || check.data?.source === 'mock')
  const verdict = mock ? undefined : (verdictProp ?? check.data?.verdict)
  const verdictReason = reasonProp ?? check.data?.reasons?.[0]
  const collapsed = building.status === 'collapsed'
  const canBuy = !collapsed && verdict != null && verdict !== 'blocked'
  return (
    <View style={styles.wrap}>
      <UiText variant="titleM">${building.symbol}</UiText>
      {!collapsed && <WatchButton buildingId={building.id} symbol={building.symbol} />}
      <View style={styles.row}>
        <WalletButton
          label={
            verdict === 'blocked' || collapsed
              ? 'Fragile · no buy'
              : mock
                ? 'Buy (needs live data)'
                : verdict
                  ? 'Buy'
                  : 'Buy (checking…)'
          }
          tone="quiet"
          disabled={!canBuy}
          style={styles.flex}
          onPress={() =>
            router.push({
              pathname: '/trade',
              params: { building_id: building.id, side: 'buy', verdict: verdict ?? '', reason: verdictReason ?? '' },
            })
          }
        />
        <WalletButton
          label="Sell"
          tone="quiet"
          style={styles.flex}
          onPress={() => router.push({ pathname: '/trade', params: { building_id: building.id, side: 'sell' } })}
        />
      </View>
      {(verdict === 'blocked' || collapsed) && verdictReason && (
        <UiText variant="caption" color={colors.textSecondary}>
          {verdictReason}
        </UiText>
      )}
      <FlagButton buildingId={building.id} symbol={building.symbol} />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[1] },
  row: { flexDirection: 'row', gap: spacing[1] },
  flex: { flex: 1 },
})
