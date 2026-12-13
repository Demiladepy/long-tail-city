import type { BuildingState } from '@theme'
import { TRADE_MEMORY_MS } from './city-events'
import { formatPct, formatUsd } from './city-format'
import { Building, CityState } from './city-types'

// Trades in the last 5 minutes at which a building counts as lit, and at which
// every window is on.
export const LIT_TRADES_5M = 10
const FULL_LIGHT_TRADES_5M = 80

// The backend sends scaffolding | alive | cracking | collapsed. The app adds
// lit (trade activity) and graduated (from `graduate` events).
export function visualState(building: Building, city: CityState, nowMs: number): BuildingState {
  if (building.status === 'collapsed') return 'collapsed'
  if (building.status === 'cracking') return 'cracking'
  if (building.status === 'scaffolding') return 'scaffolding'
  if (city.graduated[building.id]) return 'graduated'
  if (building.trades_5m >= LIT_TRADES_5M || recentTrades(building.id, city, nowMs) > 0) return 'lit'
  return 'alive'
}

export function recentTrades(id: string, city: CityState, nowMs: number) {
  return (city.trades[id] ?? []).filter((t) => nowMs - t < TRADE_MEMORY_MS).length
}

// Share of windows lit, 0 to 1. Busy buildings glow, quiet ones dim. Recent
// stream trades add light on top of the 5-minute count.
export function lightLevel(building: Building, city: CityState, nowMs: number) {
  const base = Math.min(1, building.trades_5m / FULL_LIGHT_TRADES_5M)
  const now = (city.trades[building.id] ?? []).reduce((sum, t) => {
    const age = nowMs - t
    return age >= 0 && age < TRADE_MEMORY_MS ? sum + (1 - age / TRADE_MEMORY_MS) * 0.04 : sum
  }, 0)
  return Math.min(1, base + now)
}

// One-line fact for the callout above a selected building. Facts, never verdicts.
export function buildingFact(building: Building, city: CityState) {
  const crack = city.cracks[building.id]
  if (building.status === 'cracking') {
    return crack
      ? `liquidity ${formatPct(crack.liquidity_change_pct)} in ${crack.window_min} min`
      : 'liquidity falling fast'
  }
  if (building.status === 'scaffolding') return 'on a bonding curve'
  if (city.graduated[building.id]) return 'graduated to a DEX pool'
  if (building.is_stock) return `${formatUsd(building.mcap_usd)} market cap`
  const change = building.change_24h_pct
  return change == null
    ? `${formatUsd(building.liquidity_usd)} liquidity`
    : `${formatUsd(building.liquidity_usd)} liquidity · ${formatPct(change, 1)} 24h`
}
