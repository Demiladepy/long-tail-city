// "Plant your flag on this block": a free devnet signature, so a judge with an empty
// wallet (or the Fake Wallet) completes a real sign flow in seconds. Our server pays the fee.
import { spacing } from '@theme'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { playHaptic } from '@/theme/haptics'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { useWallet } from './use-wallet'
import { FlagResult, walletApi } from './wallet-api'
import { walletErrorMessage } from './wallet-errors'
import { formatMs } from './wallet-format'
import { Notice, WalletButton } from './wallet-ui'

type Step = 'idle' | 'connecting' | 'building' | 'signing' | 'sending' | 'done' | 'error'

const LABEL: Record<Step, string> = {
  idle: 'Plant your flag (free, devnet)',
  connecting: 'Connecting…',
  building: 'Preparing…',
  signing: 'Confirm in your wallet…',
  sending: 'Planting on devnet…',
  done: 'Plant another flag',
  error: 'Try again',
}

export function FlagButton({ buildingId, symbol }: { buildingId: string; symbol?: string }) {
  const wallet = useWallet()
  const { colors } = useTheme()
  const [step, setStep] = useState<Step>('idle')
  const [result, setResult] = useState<FlagResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (!wallet) return <Notice text="Signing needs the installed app (APK), not Expo Go." />

  async function plant() {
    setError(null)
    setResult(null)
    try {
      let account = wallet!.account
      if (!account) {
        setStep('connecting')
        account = await wallet!.connect()
      }
      setStep('building')
      const built = await walletApi.flagTx(account.address, buildingId)
      setStep('signing')
      const [signed] = await wallet!.signTransactionsBase64([built.transaction_base64])
      setStep('sending')
      const res = await walletApi.flagSubmit(built.request_id, signed)
      if (res.status === 'failed') throw new Error('Devnet rejected the flag. Try again.')
      setResult(res)
      setStep('done')
      playHaptic('graduatedOnBlock')
    } catch (e) {
      setError(walletErrorMessage(e))
      setStep('error')
      playHaptic('transactionFailed')
    }
  }

  const busy = step === 'connecting' || step === 'building' || step === 'signing' || step === 'sending'
  return (
    <View style={{ gap: spacing[1] }}>
      <WalletButton
        label={LABEL[step]}
        busy={busy && step !== 'signing'}
        disabled={busy}
        tone={step === 'done' ? 'quiet' : 'primary'}
        onPress={plant}
        accessibilityHint={`Signs a free devnet message saying you planted a flag on ${symbol ? `$${symbol}` : 'this building'}. No funds move.`}
      />
      {step === 'signing' && (
        <Notice text="Your wallet is open. Approve the message to plant the flag. No funds move." />
      )}
      {error && <Notice tone="error" text={error} />}
      {result && (
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(result.explorer)}>
          <Notice
            tone="ok"
            text={`Flag planted on devnet. Confirmed in ${formatMs(result.confirmed_ms)}, finalized in ${formatMs(result.finalized_ms)} (measured from submit). Tap to view the transaction.`}
          />
        </Pressable>
      )}
      {step === 'idle' && (
        <UiText variant="caption" color={colors.textSecondary}>
          Free: a devnet signature, our server pays the fee. Works with an empty wallet.
        </UiText>
      )}
    </View>
  )
}
