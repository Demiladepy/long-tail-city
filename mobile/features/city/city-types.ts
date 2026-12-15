// Types for the v1 backend contract (docs/API.md). Field names match the JSON.

export type DistrictId = 'downtown' | 'stocks' | 'outskirts' | 'graveyard'

export type BuildingStatus = 'scaffolding' | 'alive' | 'cracking' | 'collapsed'

export interface District {
  id: DistrictId
  label: string
}

export interface Building {
  id: string
  current_pool: string
  token_mint: string
  symbol: string
  name: string
  district: DistrictId
  mcap_usd: number
  liquidity_usd: number
  // null when we have no honest number (token on the quote side of its pool).
  change_24h_pct: number | null
  trades_5m: number
  pool_created_at: string
  status: BuildingStatus
  live: boolean
  updated_at: string
  is_stock: boolean
  issuer: string | null
  flags: { is_nsfw: boolean }
  // From the live server: where the token is in its life, and how far up its bonding curve.
  stage?: 'bonding' | 'graduated' | 'dex'
  bonding_pct?: number | null
  price_usd?: number | null
  migrated_to?: string | null
}

export interface Tombstone {
  id: string
  symbol: string
  lived_seconds: number
  peak_liquidity_usd: number
  collapsed_at: string
  // Null when the collapse was confirmed by the reserve floor and no remove event was found.
  tx: string | null
  remover: string | null
}

export interface CitySnapshot {
  // 'mock' when the server has no CoinGecko key yet and serves the contract mocks.
  source?: 'live' | 'mock'
  generated_at: string
  attribution: string
  districts: District[]
  buildings: Building[]
  tombstones: Tombstone[]
}

export type StreamEvent =
  | { type: 'trades'; building_id: string; count: number; ts: string }
  | { type: 'rise'; building: Building; ts: string }
  | {
      type: 'crack'
      building_id: string
      liquidity_change_pct: number
      window_min: number
      tx: string
      remover: string
      ts: string
    }
  | { type: 'collapse'; building_id: string; tombstone: Tombstone; ts: string }
  | {
      type: 'graduate'
      building_id: string
      from_pool: string
      to_pool: string
      source: 'pointer' | 'inferred'
      ts: string
    }
  | { type: 'price'; building_id: string; mcap_usd: number; change_24h_pct: number | null; ts: string }

export interface CrackInfo {
  liquidity_change_pct: number
  window_min: number
  tx: string
  remover: string
  ts: string
}

// What the app keeps about the city: the snapshot plus what the stream has told it since.
export interface CityState {
  generatedAt: string
  districts: District[]
  buildings: Record<string, Building>
  order: string[]
  tombstones: Tombstone[]
  // Recent trade timestamps (ms) per building, for window lighting.
  trades: Record<string, number[]>
  cracks: Record<string, CrackInfo>
  graduated: Record<string, string>
  // Ids that rose (new pools) and collapsed, with their event time, for the "last hour" line.
  rose: Record<string, string>
  fell: Record<string, string>
  // A collapsed building as it stood, kept only while it falls and lies as rubble on screen.
  falling: Record<string, Building>
}
