import type { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import { createSolanaMainnet, SolanaCluster } from '@wallet-ui/react-native-kit'

// Only loaded in development builds and the APK (see components/app-providers.tsx).
// Seat C owns the cluster and identity. The uri is a placeholder until the app has a site.
export class AppConfig {
  // Mainnet: buys and sells are real (Jupiter). The devnet flag is built and sent by our backend,
  // so the wallet only signs it and the authorization stays on one chain.
  static cluster: SolanaCluster = createSolanaMainnet({
    url: process.env.EXPO_PUBLIC_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com',
  })
  static identity: DappIdentity = { name: 'Long Tail City', uri: 'https://github.com/Demiladepy/long-tail-city' }
}
