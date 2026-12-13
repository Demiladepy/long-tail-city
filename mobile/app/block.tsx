// Your Block: the buildings you hold or watch. The sign shows your Seeker ID; Genesis Token holders get a rooftop.
import { palette, radius, spacing } from '@theme'
import { router } from 'expo-router'
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { blockSign, Holding, useBlock, WatchedBuilding } from '@/features/wallet/use-block'
import { useWallet } from '@/features/wallet/use-wallet'
import { useWatchToggle } from '@/features/wallet/use-watch'
import { walletErrorMessage } from '@/features/wallet/wallet-errors'
import { formatPct, formatUsd } from '@/features/wallet/wallet-format'
import { Card, Notice, WalletButton } from '@/features/wallet/wallet-ui'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

const STATUS: Record<string, string> = {
  alive: 'Standing',
  cracking: 'Cracking',
  collapsed: 'Collapsed',
  scaffolding: 'Scaffolding',
}

export default function BlockScreen() {
  const { colors } = useTheme()
  const wallet = useWallet()
  const owner = wallet?.account?.address ?? null
  const block = useBlock(owner)
  const toggle = useWatchToggle(owner)
  const b = block.data
  const inCity = b?.holdings?.filter((h) => h.building_id) ?? []
  const elsewhere = b?.holdings?.filter((h) => !h.building_id) ?? []
  const pnl = b?.total_unrealized_pnl_usd

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={block.isRefetching}
            onRefresh={() => void block.refetch()}
            tintColor={palette.sodium}
          />
        }
      >
        <View style={styles.titleRow}>
          <UiText variant="displayS" accessibilityRole="header">
            Your Block
          </UiText>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={() => router.back()}>
            <UiText variant="titleM" color={colors.textSecondary}>
              ✕
            </UiText>
          </Pressable>
        </View>

        {b?.demo && <Notice text="Demo data · contract mocks" />}

        {/* The sign on your block */}
        <Card style={styles.sign}>
          {b?.seeker?.genesis && (
            <View
              accessible
              accessibilityLabel="Seeker Genesis Token holder"
              style={[styles.rooftop, { backgroundColor: palette.brass }]}
            >
              <UiText variant="label" color={palette.skyInk}>
                GENESIS ROOFTOP
              </UiText>
            </View>
          )}
          <UiText variant="displayM">{b ? blockSign(b) : '…'}</UiText>
          {b?.seeker?.name_source === 'owned' && (
            <UiText variant="caption" color={colors.textSecondary}>
              A .skr name this wallet holds (not its chosen primary name)
            </UiText>
          )}
          {b?.total_value_usd != null && (
            <View style={styles.totals}>
              <UiText variant="numberL">{formatUsd(b.total_value_usd)}</UiText>
              {pnl != null && (
                <UiText variant="numberM" color={pnl >= 0 ? colors.up : colors.down}>
                  {`${pnl >= 0 ? '▲' : '▼'} ${formatUsd(Math.abs(pnl))} unrealized`}
                </UiText>
              )}
            </View>
          )}
          {!owner && (
            <>
              <UiText variant="bodySmall" color={colors.textSecondary}>
                Connect a wallet to add the buildings you hold. Watching needs no wallet.
              </UiText>
              {wallet && (
                <WalletButton
                  label="Connect wallet"
                  onPress={() => wallet.connect().catch(() => {})}
                  style={styles.inline}
                />
              )}
            </>
          )}
        </Card>

        {block.error && <Notice tone="error" text={walletErrorMessage(block.error)} />}
        {b?.holdings_error && <Notice tone="error" text={b.holdings_error} />}

        {/* Held buildings */}
        {inCity.length > 0 && (
          <Section title="You hold">
            {inCity.map((h) => (
              <HoldingRow key={h.mint} h={h} />
            ))}
          </Section>
        )}

        {/* Watched buildings */}
        <Section title="You watch">
          {b?.watched.length === 0 && (
            <UiText variant="bodySmall" color={colors.textSecondary}>
              None yet. Tap a building in the city and choose Watch. You get an alert if it cracks.
            </UiText>
          )}
          {b?.watched.map((w) => (
            <WatchedRow
              key={w.building_id}
              w={w}
              onUnwatch={() => toggle.mutate({ buildingId: w.building_id, watch: false })}
            />
          ))}
        </Section>

        {/* Holdings with no building */}
        {elsewhere.length > 0 && (
          <Section title="Also in your wallet">
            <UiText variant="caption" color={colors.textSecondary}>
              These tokens have no building in the city right now.
            </UiText>
            {elsewhere.map((h) => (
              <View key={h.mint} style={styles.row}>
                <UiText variant="body" style={styles.flex}>
                  {h.symbol ?? h.mint.slice(0, 6)}
                </UiText>
                <UiText variant="numberM">{formatUsd(h.value_usd)}</UiText>
              </View>
            ))}
          </Section>
        )}

        <WalletButton label="Wallet and alerts" tone="quiet" onPress={() => router.push('/wallet')} />
        <AttributionPlaque />
      </ScrollView>
    </SafeAreaView>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <UiText variant="titleM">{title}</UiText>
      {children}
    </Card>
  )
}

function StatusTag({ status }: { status: string | null }) {
  const { colors } = useTheme()
  if (!status) return null
  const hot = status === 'cracking' || status === 'collapsed'
  return (
    <View style={[styles.tag, { borderColor: hot ? colors.alert : colors.border }]}>
      <UiText variant="label" color={hot ? colors.alert : colors.textSecondary}>
        {STATUS[status] ?? status}
      </UiText>
    </View>
  )
}

function HoldingRow({ h }: { h: Holding }) {
  const { colors } = useTheme()
  const pnl = h.unrealized_pnl_usd
  return (
    <View style={styles.holding}>
      <View style={styles.row}>
        <UiText variant="titleM" style={styles.flex}>
          ${h.symbol ?? '?'}
        </UiText>
        <StatusTag status={h.status} />
      </View>
      <View style={styles.row}>
        <UiText variant="numberM" style={styles.flex}>
          {formatUsd(h.value_usd)}
        </UiText>
        {h.change_24h_pct != null && (
          <UiText variant="numberS" color={h.change_24h_pct >= 0 ? colors.up : colors.down}>
            {`${formatPct(h.change_24h_pct, 1)} 24h`}
          </UiText>
        )}
        {pnl != null && (
          <UiText variant="numberS" color={pnl >= 0 ? colors.up : colors.down}>
            {`  PnL ${pnl >= 0 ? '+' : '−'}${formatUsd(Math.abs(pnl))}`}
          </UiText>
        )}
      </View>
      {h.status !== 'collapsed' && (
        <WalletButton
          label={h.status === 'cracking' ? `Review and sell $${h.symbol}` : 'Sell'}
          tone={h.status === 'cracking' ? 'danger' : 'quiet'}
          onPress={() => router.push({ pathname: '/trade', params: { building_id: h.building_id!, side: 'sell' } })}
        />
      )}
    </View>
  )
}

function WatchedRow({ w, onUnwatch }: { w: WatchedBuilding; onUnwatch: () => void }) {
  return (
    <View style={styles.row}>
      <UiText variant="body" style={styles.flex}>
        {w.symbol ? `$${w.symbol}` : w.building_id.slice(7, 13)}
      </UiText>
      <StatusTag status={w.status} />
      <WalletButton label="Unwatch" tone="quiet" onPress={onUnwatch} style={styles.small} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { gap: spacing[2], padding: spacing[3] },
  titleRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  sign: { alignItems: 'flex-start', gap: spacing[1] },
  rooftop: { borderRadius: radius.sm, paddingHorizontal: spacing[1], paddingVertical: 2 },
  totals: { gap: 2 },
  inline: { alignSelf: 'stretch' },
  holding: { gap: spacing[0], paddingVertical: spacing[1] },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing[1] },
  flex: { flex: 1 },
  tag: { borderRadius: radius.sm, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 1 },
  small: { minHeight: 40, paddingHorizontal: spacing[2] },
})
