// The one trade sheet: sell from the crack notification or from your block, buy from the check card.
// Shows exactly what will happen before any signature: amount, token, price impact, fees, minimum received.
// The swipe is followed by the wallet's own confirmation (Seed Vault on Seeker). Never called "instant".
import { palette, spacing } from '@theme'
import { useQuery } from '@tanstack/react-query'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { playHaptic } from '@/theme/haptics'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { getDeviceId } from './device-id'
import { SwipeToConfirm, useSwipeKey } from './swipe-to-confirm'
import { mintDecimals, useBuilding, useTokenBalance, useWallet } from './use-wallet'
import { SOL_MINT, SwapResult, USDC_MINT, walletApi } from './wallet-api'
import { walletErrorMessage, wasDeclined } from './wallet-errors'
import { formatMs, formatPct, formatUsd, fromBaseUnits, percentOf, secondsBetween, toBaseUnits } from './wallet-format'
import { Card, Notice, Row, WalletButton } from './wallet-ui'

export type Verdict = 'pass' | 'caution' | 'blocked'

export interface TradeSheetProps {
  buildingId: string
  side: 'buy' | 'sell'
  /** From the check card. Fragile (blocked) means no buy button. Sells are never blocked. */
  verdict?: Verdict
  verdictReason?: string
  /** Set when opened from a crack alert, to measure alert-to-exit. */
  alert?: { alert_id: string; sent_at: string; test?: boolean }
  onDone?: () => void
}

const BUY_SOL = ['0.01', '0.05', '0.1']
const SELL_PCT = [25, 50, 100]
const QUOTE_MAX_AGE_MS = 20_000

export function TradeSheet({ buildingId, side, verdict, verdictReason, alert, onDone }: TradeSheetProps) {
  const wallet = useWallet()
  const { colors } = useTheme()
  const building = useBuilding(buildingId)
  const mint = building.data?.token_mint
  const symbol = building.data?.symbol ?? '…'

  const inputMint = side === 'sell' ? mint : SOL_MINT
  const outputMint = side === 'sell' ? USDC_MINT : mint
  const balance = useTokenBalance(wallet, inputMint)

  const [buySol, setBuySol] = useState(BUY_SOL[0])
  const [sellPct, setSellPct] = useState(100)
  const [cautionOk, setCautionOk] = useState(false)
  const [phase, setPhase] = useState<'review' | 'signing' | 'sending' | 'done'>('review')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SwapResult | null>(null)
  const [signedAt, setSignedAt] = useState<Date | null>(null)
  const [swipeKey, resetSwipe] = useSwipeKey()

  // Alert-to-exit: log when the sheet opened from a notification (once).
  const logged = useRef(false)
  useEffect(() => {
    if (!alert || logged.current) return
    logged.current = true
    void getDeviceId().then((device_id) =>
      walletApi
        .exitTiming({
          device_id,
          alert_id: alert.alert_id,
          building_id: buildingId,
          opened_at: new Date().toISOString(),
        })
        .catch(() => {}),
    )
  }, [alert, buildingId])

  const amount = useMemo(() => {
    if (side === 'buy') return toBaseUnits(buySol, 9)
    if (!balance.data) return null
    const raw = percentOf(balance.data.raw, sellPct)
    return raw === '0' ? null : raw
  }, [side, buySol, sellPct, balance.data])

  const buyBlocked = side === 'buy' && verdict === 'blocked'
  const owner = wallet?.account?.address
  const quote = useQuery({
    queryKey: ['swap-order', owner, inputMint, outputMint, amount, side, buildingId],
    enabled: Boolean(owner && inputMint && outputMint && amount && !buyBlocked && phase === 'review'),
    refetchInterval: 15_000,
    gcTime: 0,
    retry: false,
    queryFn: () =>
      walletApi.swapOrder({
        wallet: owner!,
        inputMint: inputMint!,
        outputMint: outputMint!,
        amount: amount!,
        side,
        building_id: buildingId,
      }),
  })

  const outDecimals = useQuery({
    queryKey: ['mint-decimals', outputMint],
    enabled: Boolean(wallet && outputMint),
    staleTime: Infinity,
    queryFn: () => mintDecimals(wallet!, outputMint!),
  })

  async function confirm() {
    if (!wallet || !quote.data) return
    setError(null)
    // A quote is short-lived. If it is old, refresh and ask for the swipe again with the new numbers.
    if (Date.now() - quote.dataUpdatedAt > QUOTE_MAX_AGE_MS) {
      await quote.refetch()
      resetSwipe()
      setError('The price was refreshed. Check the numbers and swipe again.')
      return
    }
    const order = quote.data
    try {
      setPhase('signing')
      const [signed] = await wallet.signTransactionsBase64([order.transaction_base64])
      const at = new Date()
      setSignedAt(at)
      setPhase('sending')
      const res = await walletApi.swapExecute(order.request_id, signed)
      setResult(res)
      setPhase('done')
      playHaptic('graduatedOnBlock')
      if (alert) {
        const device_id = await getDeviceId()
        walletApi
          .exitTiming({
            device_id,
            alert_id: alert.alert_id,
            building_id: buildingId,
            signed_at: at.toISOString(),
            signature: res.signature,
          })
          .catch(() => {})
      }
      void balance.refetch()
    } catch (e) {
      setPhase('review')
      resetSwipe()
      setError(walletErrorMessage(e))
      if (!wasDeclined(e)) playHaptic('transactionFailed')
      void quote.refetch()
    }
  }

  // ---------- states ----------
  if (!wallet) return <Notice text="Trading needs the installed app (APK), not Expo Go." />
  if (building.isLoading) return <Notice text="Loading the building…" />
  if (!building.data)
    return (
      <Notice
        tone="error"
        text="We can't find this building in the live city right now. It may have collapsed or the app is in demo mode."
      />
    )

  const title = side === 'sell' ? `Sell $${symbol}` : `Buy $${symbol}`
  const inDecimals = side === 'sell' ? (balance.data?.decimals ?? 0) : 9
  const q = quote.data?.quote

  if (phase === 'done' && result) {
    const exitS = alert ? secondsBetween(alert.sent_at, signedAt ?? new Date()) : null
    return (
      <ScrollView contentContainerStyle={styles.body}>
        <UiText variant="displayS">{side === 'sell' ? 'Sold' : 'Bought'}</UiText>
        <Card>
          <Row label="Landed on mainnet in" value={formatMs(result.landed_ms)} />
          <Row label="Finalized in" value={formatMs(result.finalized_ms)} />
          {exitS != null && (
            <Row
              label={alert?.test ? 'Test alert to exit' : 'Alert to exit'}
              value={`${exitS} s`}
              valueColor={colors.up}
            />
          )}
          <UiText variant="caption" color={colors.textSecondary}>
            Measured on this trade, from submit. Not an estimate.
          </UiText>
        </Card>
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(result.explorer)}>
          <Notice tone="ok" text="View the transaction on Solscan" />
        </Pressable>
        <WalletButton label="Done" tone="quiet" onPress={() => onDone?.()} />
      </ScrollView>
    )
  }

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <UiText variant="displayS">{title}</UiText>
      {alert && (
        <Notice
          tone={alert.test ? 'info' : 'error'}
          text={
            alert.test
              ? 'Opened from a test alert. No market event happened.'
              : 'Opened from a crack alert on your block.'
          }
        />
      )}

      {!owner && (
        <WalletButton
          label="Connect wallet"
          onPress={() => wallet.connect().catch((e) => setError(walletErrorMessage(e)))}
        />
      )}

      {buyBlocked ? (
        <Card>
          <UiText variant="titleM" color={colors.alert}>
            Fragile · buying is off
          </UiText>
          <UiText variant="bodySmall" color={colors.textSecondary}>
            {verdictReason ?? 'This building fails one of our rules.'} These are Long Tail City's rules, not financial
            advice.
          </UiText>
        </Card>
      ) : (
        owner && (
          <>
            <View style={styles.chips} accessibilityRole="radiogroup">
              {side === 'buy'
                ? BUY_SOL.map((v) => (
                    <Chip key={v} label={`${v} SOL`} active={buySol === v} onPress={() => setBuySol(v)} />
                  ))
                : SELL_PCT.map((p) => (
                    <Chip
                      key={p}
                      label={p === 100 ? 'All' : `${p}%`}
                      active={sellPct === p}
                      onPress={() => setSellPct(p)}
                    />
                  ))}
            </View>

            {side === 'sell' && balance.data && (
              <UiText variant="bodySmall" color={colors.textSecondary}>
                You hold {fromBaseUnits(balance.data.raw, balance.data.decimals)} ${symbol}
              </UiText>
            )}
            {side === 'sell' && balance.data?.raw === '0' && (
              <Notice text={`This wallet holds no $${symbol}. Nothing to sell.`} />
            )}

            <Card>
              {quote.isLoading && (
                <UiText variant="bodySmall" color={colors.textSecondary}>
                  Getting a price from Jupiter…
                </UiText>
              )}
              {quote.error && <Notice tone="error" text={walletErrorMessage(quote.error)} />}
              {q && (
                <>
                  <Row
                    label="You pay"
                    value={`${fromBaseUnits(q.in_amount, inDecimals)} ${side === 'sell' ? `$${symbol}` : 'SOL'} (${formatUsd(q.in_usd)})`}
                  />
                  <Row
                    label="You get about"
                    value={`${outDecimals.data != null ? fromBaseUnits(q.out_amount, outDecimals.data) : '…'} ${side === 'sell' ? 'USDC' : `$${symbol}`} (${formatUsd(q.out_usd)})`}
                  />
                  {q.min_out_amount && outDecimals.data != null && (
                    <Row
                      label="At least"
                      value={`${fromBaseUnits(q.min_out_amount, outDecimals.data)} ${side === 'sell' ? 'USDC' : `$${symbol}`}`}
                    />
                  )}
                  <Row
                    label="Price impact"
                    value={formatPct(q.price_impact_pct)}
                    valueColor={(q.price_impact_pct ?? 0) > 5 ? colors.alert : undefined}
                  />
                  <Row label="Slippage limit" value={q.slippage_bps != null ? formatPct(q.slippage_bps / 100) : '—'} />
                  <Row label="Jupiter fee" value={q.fee_bps != null ? formatPct(q.fee_bps / 100) : '—'} />
                  <Row
                    label="Network fee"
                    value={q.gasless ? 'Paid by Jupiter' : `${fromBaseUnits(String(q.network_fee_lamports), 9, 9)} SOL`}
                  />
                </>
              )}
            </Card>

            {side === 'buy' && verdict === 'caution' && (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: cautionOk }}
                onPress={() => setCautionOk((v) => !v)}
                style={[styles.caution, { borderColor: cautionOk ? palette.sodium : colors.border }]}
              >
                <UiText variant="bodySmall">
                  {cautionOk ? '☑' : '☐'} Watch: {verdictReason ?? 'this building is young or thin.'} I understand and
                  still want to buy.
                </UiText>
              </Pressable>
            )}

            <Notice text="Next, your wallet asks you to confirm. On Seeker that is Seed Vault: double-tap, then fingerprint." />
            {error && <Notice tone="error" text={error} />}

            <SwipeToConfirm
              key={swipeKey}
              label={
                phase === 'signing'
                  ? 'Confirm in your wallet…'
                  : phase === 'sending'
                    ? 'Sending…'
                    : `Swipe to ${side} $${symbol}`
              }
              disabled={!q || phase !== 'review' || (side === 'buy' && verdict === 'caution' && !cautionOk)}
              onConfirm={confirm}
            />
          </>
        )
      )}

      {!owner && error && <Notice tone="error" text={error} />}
      <UiText variant="caption" color={colors.textSecondary}>
        Mainnet trade through Jupiter. These are Long Tail City's rules, not financial advice.
      </UiText>
      <AttributionPlaque />
    </ScrollView>
  )
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: active ? palette.sodium : colors.surface, borderColor: colors.border }]}
    >
      <UiText variant="label" color={active ? palette.skyInk : colors.textPrimary}>
        {label}
      </UiText>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  body: { gap: spacing[2], padding: spacing[3] },
  chips: { flexDirection: 'row', gap: spacing[1] },
  chip: { borderRadius: 999, borderWidth: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[3] },
  caution: { borderRadius: 8, borderWidth: 1, padding: spacing[2] },
})
