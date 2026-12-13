// "Watch" on the check card: adds a building to your block. Seat A drops this into the card.
import { useWallet } from './use-wallet'
import { useWatched, useWatchToggle } from './use-watch'
import { walletErrorMessage } from './wallet-errors'
import { Notice, WalletButton } from './wallet-ui'

export function WatchButton({ buildingId, symbol }: { buildingId: string; symbol?: string }) {
  const wallet = useWallet()
  const watched = useWatched()
  const toggle = useWatchToggle(wallet?.account?.address ?? null)
  const on = watched.data?.includes(buildingId) ?? false
  const name = symbol ? `$${symbol}` : 'this building'
  return (
    <>
      <WalletButton
        label={on ? 'Watching · on your block' : 'Watch (alert me if it cracks)'}
        tone={on ? 'quiet' : 'primary'}
        busy={toggle.isPending}
        onPress={() => toggle.mutate({ buildingId, watch: !on })}
        accessibilityHint={
          on
            ? `Removes ${name} from your block`
            : `Adds ${name} to your block. You get an alert if its liquidity drops sharply.`
        }
      />
      {toggle.error && <Notice tone="error" text={walletErrorMessage(toggle.error)} />}
    </>
  )
}
