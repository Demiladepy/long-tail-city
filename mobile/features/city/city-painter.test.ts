import { describe, expect, it, vi } from 'vitest'
import { buildingKey, buildingLabel, lightStep, PaintedBuilding } from './city-painter'

vi.mock('@shopify/react-native-skia', () => ({}))

const base: PaintedBuilding = {
  placed: { id: 'solana:A', x: 10, y: 20, w: 17, d: 14, h: 44 },
  state: 'lit',
  light: 0.5,
  district: 'downtown',
  label: 'BONK',
  stockMarketOpen: false,
  selected: false,
  bondingPct: null,
}

describe('picture cache key', () => {
  it('stays the same for a change too small to see, so nothing is redrawn', () => {
    expect(buildingKey({ ...base, light: 0.51 })).toBe(buildingKey(base))
    expect(buildingKey({ ...base, stockMarketOpen: true })).toBe(buildingKey(base))
  })

  it('changes with anything visible', () => {
    const changed: Partial<PaintedBuilding>[] = [
      { light: 0.8 },
      { state: 'cracking' },
      { selected: true },
      { bondingPct: 40 },
      { label: 'WIF' },
      { placed: { ...base.placed, h: 60 } },
    ]
    for (const c of changed) expect(buildingKey({ ...base, ...c })).not.toBe(buildingKey(base))
  })

  it('keeps off and full light exact', () => {
    expect(lightStep(0)).toBe(0)
    expect(lightStep(1)).toBe(1)
  })
})

describe('building names', () => {
  it('are short plain text, whatever the token calls itself', () => {
    expect(buildingLabel('BONK')).toBe('BONK')
    expect(buildingLabel('AVERYLONGSYMBOL')).toBe('AVERYLON…')
    expect(buildingLabel('WIF\u202e\n🚀')).toBe('WIF')
    expect(buildingLabel('🚀🚀')).toBeNull()
    expect(buildingLabel('?')).toBeNull()
  })
})
