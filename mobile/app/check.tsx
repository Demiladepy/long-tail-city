// The building check card: life expectancy, the facts, the verdict with its reasons, then Watch / Buy / Sell.
import { radius, spacing } from '@theme'
import { router, useLocalSearchParams } from 'expo-router'
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { API_URL } from '@/features/city/city-data'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { checkFacts, holderLine, lifeLine, useCheckCard, VERDICT_SHAPE } from '@/features/city/check-card'
import { BuildingActions } from '@/features/wallet/building-actions'
import { Card, Notice, Row, WalletButton } from '@/features/wallet/wallet-ui'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

export default function CheckScreen() {
  const { colors } = useTheme()
  const { building_id, status } = useLocalSearchParams<{ building_id: string; status?: string }>()
  const card = useCheckCard(building_id)
  const c = card.data
  const verdictColor = !c ? colors.textSecondary : c.verdict === 'pass' ? colors.up : c.verdict === 'caution' ? colors.focus : colors.alert
  const life = c ? lifeLine(c.life_expectancy) : null

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={card.isRefetching} onRefresh={() => void card.refetch()} />}
      >
        <View style={styles.header}>
          <View style={styles.flex}>
            {/* Token names are untrusted text: shown, never interpreted. */}
            <UiText variant="displayS" numberOfLines={1}>
              {c ? `$${c.symbol}` : 'Check card'}
            </UiText>
            {c?.name ? (
              <UiText variant="bodySmall" color={colors.textSecondary} numberOfLines={1}>
                {c.name}
              </UiText>
            ) : null}
          </View>
          <WalletButton label="Close" tone="quiet" onPress={() => router.back()} />
        </View>

        {c?.source === 'mock' && (
          <Notice
            text={
              API_URL
                ? 'Mock data: the server has no CoinGecko key yet. These numbers are not real.'
                : 'Demo data: a sample check card from the contract mocks. These numbers are not real.'
            }
          />
        )}
        {card.isLoading && <Notice text="Checking this building…" />}
        {card.error && <Notice tone="error" text={(card.error as Error).message} />}

        {c && life && (
          <>
            <Card>
              <UiText variant="label" color={colors.textSecondary}>
                LIFE EXPECTANCY
              </UiText>
              <UiText variant="body">{life.headline}</UiText>
              <UiText variant="caption" color={colors.textSecondary}>
                {life.basis}
              </UiText>
            </Card>

            <Card style={{ borderColor: verdictColor }}>
              <View style={styles.verdictRow} accessible accessibilityLabel={`Verdict: ${c.label}`}>
                <UiText variant="displayS" color={verdictColor}>
                  {VERDICT_SHAPE[c.verdict]}
                </UiText>
                <UiText variant="displayS" color={verdictColor}>
                  {c.label}
                </UiText>
              </View>
              {c.reasons.map((r) => (
                <UiText key={r} variant="bodySmall">
                  {`· ${r}`}
                </UiText>
              ))}
              <UiText variant="caption" color={colors.textSecondary}>
                {c.disclaimer}
              </UiText>
            </Card>

            <Card>
              <UiText variant="label" color={colors.textSecondary}>
                FACTS
              </UiText>
              {checkFacts(c).map((f) => (
                <Row key={f.label} label={f.label} value={f.value} valueColor={f.warn ? colors.alert : undefined} />
              ))}
              {c.authority_source === 'chain' && (
                <UiText variant="caption" color={colors.textSecondary}>
                  Authorities read from the token&apos;s mint account on Solana.
                </UiText>
              )}
            </Card>

            {c.top_holders.length > 0 && (
              <Card>
                <UiText variant="label" color={colors.textSecondary}>
                  TENANTS · TOP HOLDERS
                </UiText>
                {c.top_holders.slice(0, 5).map((h) => {
                  const l = holderLine(h)
                  return <Row key={h.address} label={l.who} value={l.pct} />
                })}
              </Card>
            )}

            {c.insight && (
              <Card>
                <UiText variant="label" color={colors.textSecondary}>
                  WHY IT MOVED · COINGECKO INSIGHT
                </UiText>
                <UiText variant="titleM">{c.insight.title}</UiText>
                {c.insight.description ? <UiText variant="bodySmall">{c.insight.description}</UiText> : null}
                <UiText variant="caption" color={colors.textSecondary}>
                  {c.insight.posted_at.slice(0, 16).replace('T', ' ')} UTC
                </UiText>
              </Card>
            )}

            <Card>
              <BuildingActions
                building={{ id: c.building_id, symbol: c.symbol, status: (status as never) ?? 'alive' }}
                verdict={c.source === 'mock' ? undefined : c.verdict}
                verdictReason={c.reasons[0]}
                mock={c.source === 'mock'}
              />
            </Card>

            <Pressable
              accessibilityRole="link"
              onPress={() => void Linking.openURL(`https://solscan.io/account/${c.pool}`)}
              style={styles.link}
            >
              <UiText variant="caption" color={colors.textSecondary}>
                {`Pool ${c.pool.slice(0, 6)}…${c.pool.slice(-4)} on Solscan · checked ${c.checked_at.slice(11, 16)} UTC`}
              </UiText>
            </Pressable>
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
  verdictRow: { alignItems: 'center', flexDirection: 'row', gap: spacing[1] },
  link: { borderRadius: radius.md, paddingVertical: spacing[1] },
})
