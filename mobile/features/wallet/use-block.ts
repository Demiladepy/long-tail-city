// GET /v1/block/:wallet?device_id= (or /v1/block?device_id= before a wallet is connected).
import blockMock from '@mocks/block.json'
import { useQuery } from '@tanstack/react-query'
import { API_URL } from '@/features/city/city-data'
import { getDeviceId } from './device-id'
import { ApiError } from './wallet-api'

export interface SeekerIdentity {
  name: string | null
  name_source: 'primary' | 'owned' | null
  genesis: boolean
  genesis_mint: string | null
}

export interface Holding {
  held: true
  building_id: string | null
  mint: string
  symbol: string | null
  name: string | null
  status: string | null
  balance: string
  balance_raw: string | null
  decimals: number | null
  price_usd: number | null
  value_usd: number | null
  change_24h_pct: number | null
  unrealized_pnl_usd: number | null
  realized_pnl_usd: number | null
  native: boolean
}

export interface WatchedBuilding {
  held: false
  building_id: string
  mint: string | null
  symbol: string | null
  status: string | null
}

export interface BlockData {
  wallet: string | null
  generated_at: string
  attribution: string
  seeker: SeekerIdentity | null
  total_value_usd: number | null
  total_unrealized_pnl_usd: number | null
  total_realized_pnl_usd: number | null
  holdings: Holding[] | null
  holdings_error: string | null
  watched: WatchedBuilding[]
}

export function useBlock(wallet: string | null) {
  return useQuery({
    queryKey: ['block', API_URL, wallet],
    refetchInterval: 60_000,
    queryFn: async (): Promise<BlockData & { demo: boolean }> => {
      // Demo mode (no backend): the contract mock, clearly labelled on screen.
      if (!API_URL) return { ...(blockMock as unknown as BlockData), demo: true }
      const device = encodeURIComponent(await getDeviceId())
      const url = wallet
        ? `${API_URL}/v1/block/${encodeURIComponent(wallet)}?device_id=${device}`
        : `${API_URL}/v1/block?device_id=${device}`
      const res = await fetch(url)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new ApiError(res.status, String(json.error ?? `Could not load your block (${res.status})`))
      return { ...(json as BlockData), demo: false }
    },
  })
}

/** What the sign on your block says: the Seeker ID if there is one, else a short address. */
export function blockSign(block: Pick<BlockData, 'wallet' | 'seeker'>): string {
  if (block.seeker?.name) return block.seeker.name
  if (block.wallet) return `${block.wallet.slice(0, 4)}…${block.wallet.slice(-4)}`
  return 'Your block'
}
