import { useQuery } from '@tanstack/react-query'
import { address } from '@solana/kit'
import type { SeekerWalletContextValue } from '@/components/seeker-wallet-provider'
import { nativeWalletAvailable } from '@/constants/runtime'
import { API_URL } from '@/features/city/city-data'
import type { Building, CitySnapshot } from '@/features/city/city-types'
import { SOL_MINT } from './wallet-api'

/**
 * The wallet context, or null where native wallet modules can't load (Expo Go, web).
 * `nativeWalletAvailable` is fixed for the life of the process, so the hook order never changes.
 */
export function useWallet(): SeekerWalletContextValue | null {
  if (!nativeWalletAvailable) return null
  /* eslint-disable @typescript-eslint/no-require-imports, react-hooks/rules-of-hooks -- see above */
  const { useSeekerWallet } =
    require('@/components/seeker-wallet-provider') as typeof import('@/components/seeker-wallet-provider')
  return useSeekerWallet()
  /* eslint-enable @typescript-eslint/no-require-imports, react-hooks/rules-of-hooks */
}

export interface TokenBalance {
  raw: string
  decimals: number
}

/** The wallet's balance of one mint (SPL or Token-2022), from mainnet RPC. SOL is native lamports. */
export function useTokenBalance(wallet: SeekerWalletContextValue | null, mint: string | undefined) {
  const owner = wallet?.account?.address
  return useQuery({
    queryKey: ['token-balance', owner, mint],
    enabled: Boolean(wallet && owner && mint),
    staleTime: 10_000,
    queryFn: async (): Promise<TokenBalance> => {
      const rpc = wallet!.client.rpc
      if (mint === SOL_MINT) {
        const { value } = await rpc.getBalance(owner!).send()
        return { raw: value.toString(), decimals: 9 }
      }
      const { value } = await rpc
        .getTokenAccountsByOwner(owner!, { mint: address(mint!) }, { encoding: 'jsonParsed' })
        .send()
      let raw = 0n
      let decimals = 0
      for (const acc of value) {
        const info = (acc.account.data as { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } })
          .parsed.info
        raw += BigInt(info.tokenAmount.amount)
        decimals = info.tokenAmount.decimals
      }
      if (!value.length) decimals = await mintDecimals(wallet!, mint!)
      return { raw: raw.toString(), decimals }
    },
  })
}

export async function mintDecimals(wallet: SeekerWalletContextValue, mint: string): Promise<number> {
  if (mint === SOL_MINT) return 9
  const { value } = await wallet.client.rpc.getTokenSupply(address(mint)).send()
  return value.decimals
}

/** Looks a building up in the live snapshot (shares the city's cache). Push payloads only carry the id. */
export function useBuilding(buildingId: string | undefined) {
  return useQuery({
    queryKey: ['city-snapshot', API_URL],
    enabled: Boolean(API_URL && buildingId),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetch(`${API_URL}/v1/city/snapshot`)
      if (!res.ok) throw new Error(`Snapshot request failed (${res.status})`)
      return (await res.json()) as CitySnapshot
    },
    select: (snap): Building | null => snap.buildings.find((b) => b.id === buildingId) ?? null,
  })
}
