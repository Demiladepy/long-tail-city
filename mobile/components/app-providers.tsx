import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PropsWithChildren } from 'react'
import { nativeWalletAvailable } from '@/constants/runtime'
import { ThemeProvider } from '@/theme/theme-provider'

const queryClient = new QueryClient()

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <WalletBoundary>{children}</WalletBoundary>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

// The wallet modules are required lazily so Expo Go and web never evaluate them.
// There, `useSeekerWallet()` returns an empty context: check `nativeWalletAvailable`
// before calling it.
function WalletBoundary({ children }: PropsWithChildren) {
  if (!nativeWalletAvailable) return <>{children}</>
  /* eslint-disable @typescript-eslint/no-require-imports -- lazy on purpose, see above */
  const { SeekerWalletProvider } = require('./seeker-wallet-provider') as typeof import('./seeker-wallet-provider')
  const { AppConfig } = require('../constants/app-config') as typeof import('../constants/app-config')
  /* eslint-enable @typescript-eslint/no-require-imports */
  return (
    <SeekerWalletProvider cluster={AppConfig.cluster} identity={AppConfig.identity}>
      {children}
    </SeekerWalletProvider>
  )
}
