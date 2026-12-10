import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react-native'
import { Text } from 'react-native'
import { describe, expect, it, vi } from 'vitest'
import { AppProviders } from '@/components/app-providers'
import { SeekerWalletProvider } from '@/components/seeker-wallet-provider'
import { AppConfig } from '@/constants/app-config'

// expo-constants cannot load under Vitest. Here we test the Expo Go / web path,
// where the wallet is skipped. The wallet provider is tested directly below,
// because Vitest cannot follow the lazy require() that development builds use.
vi.mock('@/constants/runtime', () => ({ isExpoGo: true, nativeWalletAvailable: false }))

describe('AppProviders', () => {
  it('renders its children without the wallet (Expo Go and web)', async () => {
    const screen = await render(
      <AppProviders>
        <Text>ready</Text>
      </AppProviders>,
    )
    expect(screen.getByText('ready')).toBeTruthy()
  })
})

describe('SeekerWalletProvider', () => {
  it('renders its children (development build)', async () => {
    const screen = await render(
      <QueryClientProvider client={new QueryClient()}>
        <SeekerWalletProvider cluster={AppConfig.cluster} identity={AppConfig.identity}>
          <Text>ready</Text>
        </SeekerWalletProvider>
      </QueryClientProvider>,
    )
    expect(screen.getByText('ready')).toBeTruthy()
  })
})
