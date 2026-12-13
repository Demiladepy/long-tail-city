// Wallet panel: connect, plant your flag, alerts on/off, "Send a test alert", your watched buildings.
import { spacing } from '@theme'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { getDeviceId } from '@/features/wallet/device-id'
import { FlagButton } from '@/features/wallet/flag-button'
import { pushPermission, registerForPush, type PushStatus } from '@/features/wallet/notifications'
import { useWallet } from '@/features/wallet/use-wallet'
import { useWatched, useWatchToggle } from '@/features/wallet/use-watch'
import { walletApi } from '@/features/wallet/wallet-api'
import { walletErrorMessage } from '@/features/wallet/wallet-errors'
import { poolOf, shortAddress } from '@/features/wallet/wallet-format'
import { Card, Notice, WalletButton } from '@/features/wallet/wallet-ui'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'

const PUSH_TEXT: Record<PushStatus, string> = {
  granted: 'Alerts are on for this phone.',
  denied: 'Notifications are off for Long Tail City. Turn them on in Android settings to get crack alerts.',
  unavailable: 'Push alerts need a real phone, not an emulator.',
  'no-project': 'This build has no Expo project id, so it cannot receive push alerts yet.',
}

export default function WalletScreen() {
  const { colors } = useTheme()
  const wallet = useWallet()
  const watched = useWatched()
  const owner = wallet?.account?.address ?? null
  const toggle = useWatchToggle(owner)
  const [msg, setMsg] = useState<{ tone: 'info' | 'error' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const perm = useQuery({ queryKey: ['push-permission'], queryFn: pushPermission })

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg({ tone: 'error', text: walletErrorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  const enableAlerts = () =>
    run('push', async () => {
      const s = await registerForPush(owner)
      setMsg({ tone: s === 'granted' ? 'ok' : 'error', text: PUSH_TEXT[s] })
      void perm.refetch()
    })

  const sendTest = () =>
    run('test', async () => {
      const s = await registerForPush(owner)
      if (s !== 'granted') return setMsg({ tone: 'error', text: PUSH_TEXT[s] })
      const res = await walletApi.testAlert(await getDeviceId(), watched.data?.[0])
      setMsg({
        tone: 'ok',
        text: res.sent ? 'Test alert sent. It is labelled as a test: no market event happened.' : 'No alert was sent.',
      })
    })

  const flagBuilding = watched.data?.[0]

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.titleRow}>
          <UiText variant="displayS">Your wallet</UiText>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={() => router.back()}>
            <UiText variant="titleM" color={colors.textSecondary}>
              ✕
            </UiText>
          </Pressable>
        </View>

        {/* Connect */}
        <Card>
          {!wallet ? (
            <Notice text="The wallet needs the installed app (APK), not Expo Go." />
          ) : owner ? (
            <>
              <UiText variant="titleM">Connected</UiText>
              <UiText variant="numberM" color={colors.textSecondary}>
                {shortAddress(owner, 6)}
              </UiText>
              <WalletButton
                label="Disconnect"
                tone="quiet"
                busy={busy === 'disconnect'}
                onPress={() => run('disconnect', () => wallet.disconnect())}
              />
            </>
          ) : (
            <>
              <UiText variant="bodySmall" color={colors.textSecondary}>
                Connect to see your holdings on your block and to buy or sell. Watching needs no wallet.
              </UiText>
              <WalletButton
                label="Connect wallet"
                busy={busy === 'connect'}
                onPress={() =>
                  run('connect', async () => {
                    const a = await wallet.connect()
                    await registerForPush(a.address).catch(() => {})
                  })
                }
              />
            </>
          )}
        </Card>

        {/* Alerts */}
        <Card>
          <UiText variant="titleM">Crack alerts</UiText>
          <UiText variant="bodySmall" color={colors.textSecondary}>
            When a building you watch or hold loses liquidity fast, you get an alert with a prepared sell.
          </UiText>
          {perm.data !== 'granted' && (
            <WalletButton label="Turn on alerts" busy={busy === 'push'} onPress={enableAlerts} />
          )}
          <WalletButton
            label="Send a test alert"
            tone="quiet"
            busy={busy === 'test'}
            disabled={!watched.data?.length}
            onPress={sendTest}
            accessibilityHint="Sends a notification labelled as a test, so you can try the sell sheet. No market event."
          />
          {!watched.data?.length && (
            <UiText variant="caption" color={colors.textSecondary}>
              Watch a building first, then you can send yourself a test alert.
            </UiText>
          )}
        </Card>

        {msg && <Notice tone={msg.tone} text={msg.text} />}

        {/* Flag */}
        <Card>
          <UiText variant="titleM">Plant your flag</UiText>
          {flagBuilding ? (
            <FlagButton buildingId={flagBuilding} />
          ) : (
            <UiText variant="bodySmall" color={colors.textSecondary}>
              Watch a building, then plant your flag on it here or from its card.
            </UiText>
          )}
        </Card>

        {/* Watched */}
        <Card>
          <UiText variant="titleM">Watched buildings</UiText>
          {watched.isLoading && (
            <UiText variant="bodySmall" color={colors.textSecondary}>
              Loading…
            </UiText>
          )}
          {watched.error && <Notice tone="error" text={walletErrorMessage(watched.error)} />}
          {watched.data?.length === 0 && (
            <UiText variant="bodySmall" color={colors.textSecondary}>
              None yet. Tap a building in the city and choose Watch.
            </UiText>
          )}
          {watched.data?.map((id) => (
            <View key={id} style={styles.watchRow}>
              <UiText variant="numberS" style={styles.flex}>
                {shortAddress(poolOf(id), 6)}
              </UiText>
              <WalletButton
                label="Sell"
                tone="quiet"
                style={styles.small}
                onPress={() => router.push({ pathname: '/trade', params: { building_id: id, side: 'sell' } })}
              />
              <WalletButton
                label="Unwatch"
                tone="quiet"
                style={styles.small}
                onPress={() => toggle.mutate({ buildingId: id, watch: false })}
              />
            </View>
          ))}
        </Card>

        <AttributionPlaque />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { gap: spacing[2], padding: spacing[3] },
  titleRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  watchRow: { alignItems: 'center', flexDirection: 'row', gap: spacing[1] },
  flex: { flex: 1 },
  small: { minHeight: 40, paddingHorizontal: spacing[2] },
})
