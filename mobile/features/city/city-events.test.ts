import snapshotMock from '@mocks/snapshot.json'
import streamMock from '@mocks/stream-events.json'
import { describe, expect, it } from 'vitest'
import { visualState } from './building-state'
import { applyEvent, cityFromSnapshot, lastHourCounts, TRADE_MEMORY_MS, openingDistrict } from './city-events'
import { CitySnapshot, StreamEvent } from './city-types'

const snapshot = snapshotMock as unknown as CitySnapshot
const events = streamMock as unknown as StreamEvent[]
const byType = <T extends StreamEvent['type']>(type: T) =>
  events.find((e) => e.type === type) as Extract<StreamEvent, { type: T }>

describe('applyEvent', () => {
  it('adds a risen building once and records it', () => {
    const city = cityFromSnapshot(snapshot)
    const rise = byType('rise')
    const once = applyEvent(city, rise)
    const twice = applyEvent(once, rise)
    expect(once.order).toContain(rise.building.id)
    expect(twice.order.filter((id) => id === rise.building.id)).toHaveLength(1)
    expect(once.rose[rise.building.id]).toBe(rise.ts)
  })

  it('marks a crack with its facts', () => {
    const crack = byType('crack')
    const city = applyEvent(cityFromSnapshot(snapshot), crack)
    expect(city.buildings[crack.building_id].status).toBe('cracking')
    expect(city.cracks[crack.building_id].liquidity_change_pct).toBe(-62)
  })

  it('moves a collapsed building to the graveyard without duplicating its tombstone', () => {
    const base = cityFromSnapshot(snapshot)
    const collapse: StreamEvent = { ...byType('collapse'), building_id: 'solana:MOCKPOOL1' }
    const city = applyEvent(base, collapse)
    expect(city.buildings['solana:MOCKPOOL1']).toBeUndefined()
    expect(city.order).not.toContain('solana:MOCKPOOL1')
    // The mock tombstone is already in the snapshot.
    expect(city.tombstones).toHaveLength(base.tombstones.length)
  })

  it('graduates a scaffolding building up, never down', () => {
    const graduate = byType('graduate')
    const city = applyEvent(cityFromSnapshot(snapshot), graduate)
    const building = city.buildings[graduate.building_id]
    expect(building.status).toBe('alive')
    expect(building.current_pool).toBe(graduate.to_pool)
    expect(visualState(building, city, Date.parse(graduate.ts))).toBe('graduated')
  })

  it('forgets trades after the fade window', () => {
    const trades = byType('trades')
    const t0 = Date.parse(trades.ts)
    let city = applyEvent(cityFromSnapshot(snapshot), trades, t0)
    expect(city.trades[trades.building_id]).toHaveLength(trades.count)
    city = applyEvent(city, { ...trades, count: 1 }, t0 + TRADE_MEMORY_MS + 1)
    expect(city.trades[trades.building_id]).toHaveLength(1)
  })

  it('ignores events for unknown buildings', () => {
    const city = cityFromSnapshot(snapshot)
    expect(applyEvent(city, { ...byType('price'), building_id: 'solana:NOPE' })).toBe(city)
  })
})

describe('lastHourCounts', () => {
  it('counts only the last hour', () => {
    const now = Date.parse('2026-12-09T20:30:00Z')
    let city = cityFromSnapshot(snapshot)
    city = applyEvent(city, byType('rise')) // 20:00, inside
    city = applyEvent(city, byType('graduate')) // 20:05, inside
    city = applyEvent(city, byType('collapse')) // 8 Dec, outside
    expect(lastHourCounts(city, now)).toEqual({ rose: 2, fell: 0, graduated: 1 }) // the rise, and a pool created at 19:30
  })
})

describe('openingDistrict', () => {
  const at = (counts: Record<string, number>) => {
    const ids = Object.entries(counts).flatMap(([d, n]) => Array.from({ length: n }, (_, i) => [`${d}${i}`, d]))
    return {
      order: ids.map(([id]) => id),
      buildings: Object.fromEntries(ids.map(([id, district]) => [id, { id, district }])),
    } as unknown as Parameters<typeof openingDistrict>[0]
  }
  it('is Downtown when it has buildings, else the fullest district', () => {
    expect(openingDistrict(null)).toBe('downtown')
    expect(openingDistrict(at({ downtown: 5, outskirts: 90 }))).toBe('downtown')
    expect(openingDistrict(at({ downtown: 0, stocks: 33, outskirts: 90 }))).toBe('outskirts')
    expect(openingDistrict(at({ downtown: 2, stocks: 1 }))).toBe('downtown')
  })
})

describe('last hour counts from the snapshot', () => {
  it('counts new pools and gravestones the app never saw happen, each once', () => {
    const now = Date.parse('2026-12-15T22:00:00Z')
    const ago = (min: number) => new Date(now - min * 60_000).toISOString()
    const state = {
      order: ['a', 'b', 'c'],
      buildings: {
        a: { id: 'a', pool_created_at: ago(5) },
        b: { id: 'b', pool_created_at: ago(90) },
        c: { id: 'c', pool_created_at: null },
      },
      tombstones: [
        { id: 'x', collapsed_at: ago(10) },
        { id: 'y', collapsed_at: ago(200) },
      ],
      rose: { a: ago(4) },
      fell: { x: ago(10) },
      graduated: {},
    } as unknown as Parameters<typeof lastHourCounts>[0]
    expect(lastHourCounts(state, now)).toEqual({ rose: 1, fell: 1, graduated: 0 })
  })
})
