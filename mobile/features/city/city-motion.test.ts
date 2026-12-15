import snapshotMock from '@mocks/snapshot.json'
import streamMock from '@mocks/stream-events.json'
import { describe, expect, it } from 'vitest'
import { applyEvent, cityFromSnapshot, resyncFromSnapshot } from './city-events'
import {
  animatingIds,
  anyAnimating,
  blockHaptics,
  buildingMotion,
  COLLAPSE_MS,
  easeOut,
  isBuried,
  RISE_MS,
  RUBBLE_MS,
} from './city-motion'
import { CitySnapshot, StreamEvent } from './city-types'

const snapshot = snapshotMock as unknown as CitySnapshot
const events = streamMock as unknown as StreamEvent[]
const byType = (t: StreamEvent['type']) => events.find((e) => e.type === t)!

describe('event animations', () => {
  it('eases out and never overshoots', () => {
    const samples = Array.from({ length: 21 }, (_, i) => easeOut(i / 20))
    expect(samples[0]).toBe(0)
    expect(samples[20]).toBe(1)
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1])
      expect(samples[i]).toBeLessThanOrEqual(1)
    }
    // Ease-out: most of the move happens early.
    expect(easeOut(0.5)).toBeGreaterThan(0.8)
  })

  it('a rise animates from its event time and then stops', () => {
    const rise = byType('rise') as Extract<StreamEvent, { type: 'rise' }>
    const city = applyEvent(cityFromSnapshot(snapshot), rise)
    const t0 = Date.parse(rise.ts)
    expect(buildingMotion(rise.building.id, city, t0 + RISE_MS / 2).rise).toBeCloseTo(0.5)
    expect(buildingMotion(rise.building.id, city, t0 + RISE_MS + 1).rise).toBeNull()
    expect(animatingIds(city, t0 + 10)).toContain(rise.building.id)
    expect(anyAnimating(city, t0 + RISE_MS + 1)).toBe(false)
  })

  it('reduced motion shows end states only', () => {
    const rise = byType('rise') as Extract<StreamEvent, { type: 'rise' }>
    const city = applyEvent(cityFromSnapshot(snapshot), rise)
    const m = buildingMotion(rise.building.id, city, Date.parse(rise.ts) + 10, true)
    expect(m).toEqual({ rise: null, crack: null, fall: null, graduate: null })
  })

  it('a collapsed building falls, lies as rubble, then only its tombstone remains', () => {
    const collapse = { ...byType('collapse'), building_id: 'solana:MOCKPOOL1' } as StreamEvent
    const base = cityFromSnapshot(snapshot)
    const city = applyEvent(base, collapse)
    const t0 = Date.parse(collapse.ts)
    // Gone from the living city, kept for its fall.
    expect(city.buildings['solana:MOCKPOOL1']).toBeUndefined()
    expect(city.falling['solana:MOCKPOOL1']?.status).toBe('collapsed')
    expect(buildingMotion('solana:MOCKPOOL1', city, t0 + COLLAPSE_MS / 2).fall).toBeCloseTo(0.5)
    expect(isBuried('solana:MOCKPOOL1', city, t0 + COLLAPSE_MS + 10)).toBe(false)
    expect(isBuried('solana:MOCKPOOL1', city, t0 + COLLAPSE_MS + RUBBLE_MS + 10)).toBe(true)
  })

  it('a resync keeps a recent fall but forgets old ones', () => {
    const collapse = {
      ...byType('collapse'),
      building_id: 'solana:MOCKPOOL1',
      ts: new Date().toISOString(),
    } as StreamEvent
    const city = applyEvent(cityFromSnapshot(snapshot), collapse)
    expect(resyncFromSnapshot(city, snapshot).falling['solana:MOCKPOOL1']).toBeDefined()
    const old = { ...city, fell: { ...city.fell, 'solana:MOCKPOOL1': '2026-01-01T00:00:00Z' } }
    expect(resyncFromSnapshot(old, snapshot).falling['solana:MOCKPOOL1']).toBeUndefined()
  })
})

describe('haptics on your own block', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  const ts = new Date(now - 1000).toISOString()
  const base = cityFromSnapshot(snapshot)
  const crack = { ...byType('crack'), building_id: 'solana:MOCKPOOL1', ts } as StreamEvent
  const cracked = applyEvent(base, crack)

  it('buzzes REJECT for a crack on a building you hold or watch', () => {
    expect(blockHaptics(base, cracked, new Set(['solana:MOCKPOOL1']), now)).toEqual(['crackOnBlock'])
  })

  it('stays silent for the rest of the city', () => {
    expect(blockHaptics(base, cracked, new Set(['solana:SOMEONE_ELSE']), now)).toEqual([])
    expect(blockHaptics(base, cracked, new Set(), now)).toEqual([])
  })

  it('never replays old events or the first load', () => {
    expect(blockHaptics(null, cracked, new Set(['solana:MOCKPOOL1']), now)).toEqual([])
    expect(blockHaptics(base, cracked, new Set(['solana:MOCKPOOL1']), now + 60_000)).toEqual([])
    expect(blockHaptics(cracked, cracked, new Set(['solana:MOCKPOOL1']), now)).toEqual([])
  })

  it('collapse buzzes, graduation confirms', () => {
    const collapse = { ...byType('collapse'), building_id: 'solana:MOCKPOOL1', ts } as StreamEvent
    expect(blockHaptics(base, applyEvent(base, collapse), new Set(['solana:MOCKPOOL1']), now)).toEqual([
      'collapseOnBlock',
    ])
    const grad = { ...byType('graduate'), ts } as StreamEvent
    const id = (grad as Extract<StreamEvent, { type: 'graduate' }>).building_id
    expect(blockHaptics(base, applyEvent(base, grad), new Set([id]), now)).toEqual(['graduatedOnBlock'])
  })
})
