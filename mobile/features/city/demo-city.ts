import { Building, BuildingStatus, DistrictId, Tombstone } from './city-types'

// Filler buildings so the mock city looks like a city. Everything here is made
// up and the screen labels it "Demo data". Deterministic, so the layout is stable.

export function seededRandom(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TICKERS = [
  'KITE',
  'OWL',
  'JUP',
  'BONK',
  'PYTH',
  'WREN',
  'LARK',
  'FERN',
  'MOSS',
  'TIDE',
  'EMBER',
  'GULL',
  'REED',
  'SLATE',
  'BIRCH',
  'CROW',
  'DUNE',
  'FLINT',
  'HAZE',
  'IRIS',
  'JADE',
  'KELP',
  'LYNX',
  'MINK',
  'NOVA',
  'ORCA',
]
const STOCKS = ['AAPLx', 'TSLAx', 'NVDAx', 'MSFTx', 'SPYx', 'AMZNx', 'GOOGLx', 'METAx']
const DEAD = ['MOTH', 'GNAT', 'FLEA', 'MITE', 'WISP', 'HUSK', 'SOOT', 'ASH', 'DUSK', 'VOID']

// `extra` adds that many more filler buildings, split between Downtown and New
// Town, to test zoom, pan and frame rate on a big city.
export function demoBuildings(nowMs: number, seed = 7, extra = 0): Building[] {
  const rand = seededRandom(seed)
  const buildings: Building[] = []
  const make = (symbol: string, district: DistrictId, i: number, status: BuildingStatus, isStock = false): Building => {
    const scale = district === 'downtown' ? 3 : district === 'stocks' ? 2.5 : 0
    const mcap = 10 ** (4.5 + scale + rand() * 1.8)
    const liquidity = mcap * (0.05 + rand() * 0.2)
    const ageH = district === 'outskirts' ? rand() * 20 : 24 + rand() * 900
    return {
      id: `demo:${district}:${i}`,
      current_pool: `DEMOPOOL${district}${i}`,
      token_mint: `DEMOMINT${district}${i}`,
      symbol,
      name: `${symbol} (demo)`,
      district,
      mcap_usd: Math.round(mcap),
      liquidity_usd: Math.round(liquidity),
      change_24h_pct: Math.round((rand() * 40 - 18) * 10) / 10,
      trades_5m: Math.round(district === 'downtown' ? 10 + rand() * 90 : rand() * 40),
      pool_created_at: new Date(nowMs - ageH * 3600_000).toISOString(),
      status,
      live: true,
      updated_at: new Date(nowMs).toISOString(),
      is_stock: isStock,
      issuer: isStock ? 'Demo issuer' : null,
      flags: { is_nsfw: false },
    }
  }
  TICKERS.slice(0, 9).forEach((s, i) => buildings.push(make(s, 'downtown', i, 'alive')))
  STOCKS.slice(0, 6).forEach((s, i) => buildings.push(make(s, 'stocks', i, 'alive', true)))
  TICKERS.slice(9, 19).forEach((s, i) => buildings.push(make(s, 'outskirts', i, i % 3 === 0 ? 'scaffolding' : 'alive')))
  for (let i = 0; i < extra; i++) {
    const district: DistrictId = i % 2 === 0 ? 'downtown' : 'outskirts'
    const n = 100 + i
    const status: BuildingStatus = district === 'outskirts' && i % 7 === 1 ? 'scaffolding' : 'alive'
    buildings.push(make(`${TICKERS[i % TICKERS.length]}${Math.floor(i / TICKERS.length) + 2}`, district, n, status))
  }
  return buildings
}

export function demoTombstones(nowMs: number, seed = 11): Tombstone[] {
  const rand = seededRandom(seed)
  return DEAD.slice(0, 8).map((symbol, i) => ({
    id: `demo:graveyard:${i}`,
    symbol,
    lived_seconds: Math.round(1800 + rand() * 86_400 * 2),
    peak_liquidity_usd: Math.round(10 ** (3.5 + rand() * 2.8)),
    collapsed_at: new Date(nowMs - (2 + rand() * 40) * 3600_000).toISOString(),
    tx: 'DEMO_TX',
    remover: 'DEMO_REMOVER',
  }))
}
