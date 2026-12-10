import snapshotMock from '@mocks/snapshot.json'
import { describe, expect, it } from 'vitest'
import { buildingFact, LIT_TRADES_5M, visualState } from './building-state'
import { applyEvent, cityFromSnapshot } from './city-events'
import { formatLifespan, formatPct, formatUsd } from './city-format'
import { buildingSize, drawOrder, hitTest, layoutBuildings, layoutGraveyard } from './city-layout'
import { CitySnapshot } from './city-types'
import { demoBuildings, demoTombstones } from './demo-city'
import { isUsMarketOpen } from './market-hours'

const snapshot = snapshotMock as unknown as CitySnapshot
const NOW = Date.parse('2026-12-09T20:00:00Z')

describe('visualState', () => {
  const city = cityFromSnapshot(snapshot)
  const get = (id: string) => city.buildings[id]

  it('follows the backend status', () => {
    expect(visualState(get('solana:MOCKPOOL2'), city, NOW)).toBe('cracking')
    expect(visualState(get('solana:MOCKPOOL5'), city, NOW)).toBe('scaffolding')
  })

  it('is lit when trading is busy and alive when quiet', () => {
    const busy = get('solana:MOCKPOOL1')
    expect(busy.trades_5m).toBeGreaterThanOrEqual(LIT_TRADES_5M)
    expect(visualState(busy, city, NOW)).toBe('lit')
    expect(visualState({ ...busy, trades_5m: 0 }, city, NOW)).toBe('alive')
  })

  it('states facts, not verdicts', () => {
    const crack = {
      type: 'crack',
      building_id: 'solana:MOCKPOOL2',
      liquidity_change_pct: -62,
      window_min: 4,
      tx: 't',
      remover: 'r',
      ts: '2026-12-09T19:58:00Z',
    } as const
    const cracked = applyEvent(city, crack)
    const fact = buildingFact(cracked.buildings['solana:MOCKPOOL2'], cracked)
    expect(fact).toBe('liquidity −62% in 4 min')
    expect(fact).not.toMatch(/rug|scam/i)
  })
})

describe('formatting', () => {
  it('formats money, percentages and lifespans like the art board', () => {
    expect(formatUsd(41_200)).toBe('$41.2K')
    expect(formatUsd(1_200_000)).toBe('$1.2M')
    expect(formatPct(-92)).toBe('−92%')
    expect(formatPct(18.5, 1)).toBe('+18.5%')
    expect(formatLifespan(19 * 3600 + 42 * 60)).toBe('19h 42m')
  })
})

describe('layout', () => {
  const buildings = demoBuildings(NOW).filter((b) => b.district === 'downtown')

  it('makes bigger market caps taller and more liquidity wider', () => {
    const small = buildingSize({ ...buildings[0], mcap_usd: 1e5, liquidity_usd: 1e4 }, 300)
    const big = buildingSize({ ...buildings[0], mcap_usd: 1e9, liquidity_usd: 1e7 }, 300)
    expect(big.h).toBeGreaterThan(small.h)
    expect(big.w).toBeGreaterThan(small.w)
  })

  it('keeps every building inside the scene', () => {
    const layout = layoutBuildings(buildings, 360, 600)
    for (const b of layout.buildings) {
      expect(b.x - b.w).toBeGreaterThanOrEqual(0)
      expect(b.x + b.d).toBeLessThanOrEqual(layout.width)
      expect(b.y - b.h - (b.w + b.d) / 2).toBeGreaterThan(0)
    }
  })

  it('hits the front-most building under a tap and nothing in empty sky', () => {
    const layout = layoutBuildings(buildings, 360, 600)
    const front = drawOrder(layout.buildings).at(-1)!
    expect(hitTest(layout, front.x, front.y - 2)).toBe(front.id)
    expect(hitTest(layout, 2, 2)).toBeNull()
  })

  it('places every tombstone on the graveyard hill', () => {
    const layout = layoutGraveyard(demoTombstones(NOW), 360, 600)
    expect(layout.tombstones).toHaveLength(8)
    const hill = layout.hill!
    for (const t of layout.tombstones) {
      const nx = (t.x - hill.cx) / hill.rx
      const ny = (t.y - hill.cy) / hill.ry
      expect(nx * nx + ny * ny).toBeLessThanOrEqual(1)
    }
  })
})

describe('isUsMarketOpen', () => {
  it('follows New York hours across daylight saving', () => {
    expect(isUsMarketOpen(new Date('2026-12-09T14:30:00Z'))).toBe(true) // 09:30 EST, Wednesday
    expect(isUsMarketOpen(new Date('2026-12-09T14:29:00Z'))).toBe(false)
    expect(isUsMarketOpen(new Date('2026-12-09T21:00:00Z'))).toBe(false) // 16:00 EST
    expect(isUsMarketOpen(new Date('2026-07-08T13:30:00Z'))).toBe(true) // 09:30 EDT
    expect(isUsMarketOpen(new Date('2026-12-12T15:00:00Z'))).toBe(false) // Saturday
  })
})
