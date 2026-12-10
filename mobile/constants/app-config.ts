import type { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import { createSolanaDevnet, SolanaCluster } from '@wallet-ui/react-native-kit'

// Only loaded in development builds and the APK (see components/app-providers.tsx).
// Seat C owns the cluster and identity. The uri is a placeholder until the app has a site.
export class AppConfig {
  static cluster: SolanaCluster = createSolanaDevnet({ url: 'https://api.devnet.solana.com' })
  static identity: DappIdentity = { name: 'Long Tail City', uri: 'https://github.com/Demiladepy/long-tail-city' }
}
