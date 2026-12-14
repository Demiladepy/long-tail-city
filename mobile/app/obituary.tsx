// Yesterday's obituary: the card the server draws for X, and its facts.
import { radius, spacing } from '@theme'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Image, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { API_URL } from '@/features/city/city-data'
import { formatLifespan, formatUsd } from '@/features/city/city-format'
import { Card, Notice, Row, WalletButton } from '@/features/wallet/wallet-ui'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

interface ObitEntry {
  id: string
  symbol: string
  lived_seconds: number | null
  peak_liquidity_usd: number
}
interface Obituary {
  date: string
  count: number
  total_peak_liquidity_usd: number
  shortest: ObitEntry | null
  longest: ObitEntry | null
  biggest: ObitEntry[]
  source: 'live' | 'mock'
  image_url: string
}

const lived = (s: number | null) => (s == null ? 'lifespan unknown' : formatLifespan(s))

export default function ObituaryScreen() {
  const { colors } = useTheme()
  const obit = useQuery({
    queryKey: ['obituary', API_URL],
    enabled: Boolean(API_URL),
    queryFn: async (): Promise<Obituary> => {
      const res = await fetch(`${API_URL}/v1/obituary/today`)
      if (!res.ok) throw new Error(`Could not load the obituary (${res.status})`)
      return res.json()
    },
  })
  const o = obit.data

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.header}>
          <UiText variant="displayS" style={styles.flex}>
            Obituary
          </UiText>
          <WalletButton label="Close" tone="quiet" onPress={() => router.back()} />
        </View>
        {!API_URL && <Notice text="Demo mode: the daily obituary card is drawn by the server." />}
        {obit.isLoading && <Notice text="Loading yesterday's obituary…" />}
        {obit.error && <Notice tone="error" text={(obit.error as Error).message} />}
        {o?.source === 'mock' && <Notice text="Mock data: the server has no CoinGecko key yet. Not real." />}
        {o && (
          <>
            <Image
              source={{ uri: `${API_URL}${o.image_url}` }}
              style={[styles.card, { borderColor: colors.border }]}
              accessibilityLabel={`Obituary card: ${o.count} buildings fell on ${o.date}`}
              resizeMode="contain"
            />
            <Card>
              <UiText variant="body">{`${o.count === 1 ? '1 building' : `${o.count} buildings`} fell on ${o.date} (UTC)`}</UiText>
              <Row label="Peak liquidity between them" value={formatUsd(o.total_peak_liquidity_usd)} />
              {o.shortest && (
                <Row label="Shortest life" value={`$${o.shortest.symbol} · ${lived(o.shortest.lived_seconds)}`} />
              )}
              {o.longest && (
                <Row label="Longest life" value={`$${o.longest.symbol} · ${lived(o.longest.lived_seconds)}`} />
              )}
            </Card>
            {o.biggest.length > 0 && (
              <Card>
                <UiText variant="bodySmall" color={colors.textSecondary}>
                  BIGGEST BY PEAK LIQUIDITY
                </UiText>
                {o.biggest.map((b) => (
                  <Row
                    key={b.id}
                    label={`$${b.symbol}`}
                    value={`${formatUsd(b.peak_liquidity_usd)} · ${lived(b.lived_seconds)}`}
                  />
                ))}
              </Card>
            )}
            <UiText variant="bodySmall" color={colors.textSecondary}>
              Lifespan is collapse time minus pool creation. Facts, not verdicts.
            </UiText>
          </>
        )}
        <AttributionPlaque />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { gap: spacing[2], padding: spacing[3], paddingBottom: spacing[6] },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  card: { width: '100%', aspectRatio: 1200 / 675, borderRadius: radius.md, borderWidth: 1 },
})
