import { describe, expect, it } from 'vitest'
import { Building } from './city-types'
import { layoutBuildings, layoutGraveyard, rowCount } from './city-layout'
import { demoBuildings, demoTombstones } from './demo-city'
import {
  clampScale,
  clampTransform,
  initialTransform,
  MAX_SCALE,
  minScale,
  toContent,
  translateBounds,
  Viewport,
  zoomAround,
} from './zoom-math'

const big: Viewport = { viewWidth: 400, viewHeight: 600, contentWidth: 2000, contentHeight: 1500 }
const small: Viewport = { viewWidth: 400, viewHeight: 600, contentWidth: 400, contentHeight: 600 }

describe('zoom maths', () => {
  it('zooms out only until the whole district fits, and in up to the maximum', () => {
    expect(minScale(big)).toBeCloseTo(0.2)
    expect(clampScale(0.01, big)).toBeCloseTo(0.2)
    expect(clampScale(99, big)).toBe(MAX_SCALE)
    expect(minScale(small)).toBe(1)
  })

  it('keeps the point under the fingers fixed while zooming', () => {
    const from = { scale: 1, tx: -300, ty: -100 }
    const before = toContent(150, 220, from)
    const after = toContent(150, 220, zoomAround(150, 220, from, 2.5))
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('never pans past the edges, and centres content smaller than the view', () => {
    const pastLeft = clampTransform({ scale: 1, tx: 500, ty: 0 }, big)
    expect(pastLeft.tx).toBe(0)
    const pastRight = clampTransform({ scale: 1, tx: -99_999, ty: -99_999 }, big)
    expect(pastRight.tx).toBe(400 - 2000)
    expect(pastRight.ty).toBe(600 - 1500)
    const fitted = clampTransform({ scale: 0.2, tx: 123, ty: 0 }, big)
    expect(fitted.tx).toBeCloseTo((400 - 2000 * 0.2) / 2)
    expect(translateBounds(0.2, 400, 2000)[0]).toBeCloseTo(translateBounds(0.2, 400, 2000)[1])
  })

  it('starts at 1:1, centred, showing the back rows', () => {
    const start = initialTransform(big)
    expect(start).toEqual({ scale: 1, tx: (400 - 2000) / 2, ty: 0 })
    expect(initialTransform(small)).toEqual({ scale: 1, tx: 0, ty: 0 })
  })
})

describe('large districts', () => {
  const now = Date.parse('2026-12-09T20:00:00Z')
  const template = demoBuildings(now)[0]
  const many: Building[] = Array.from({ length: 1500 }, (_, i) => ({
    ...template,
    id: `big:${i}`,
    mcap_usd: 10 ** (4 + ((i * 7919) % 5000) / 1000),
    liquidity_usd: 10 ** (3 + ((i * 104729) % 4000) / 1000),
  }))

  it('adds rows as the district grows', () => {
    expect(rowCount(10)).toBe(2)
    expect(rowCount(1500)).toBeGreaterThan(20)
  })

  it('lays 1,500 buildings out as a roughly square city inside its bounds', () => {
    const layout = layoutBuildings(many, 400, 600)
    expect(layout.buildings).toHaveLength(1500)
    expect(layout.width / layout.height).toBeGreaterThan(0.5)
    expect(layout.width / layout.height).toBeLessThan(3)
    for (const b of layout.buildings) {
      expect(b.x - b.w).toBeGreaterThanOrEqual(0)
      expect(b.x + b.d).toBeLessThanOrEqual(layout.width)
      expect(b.y).toBeLessThanOrEqual(layout.height)
      expect(b.y - b.h - (b.w + b.d) / 2).toBeGreaterThan(0)
    }
  })

  it('grows the graveyard hill so many tombstones still fit on it', () => {
    const lots = Array.from({ length: 120 }, (_, i) => ({ ...demoTombstones(now)[0], id: `t:${i}` }))
    const layout = layoutGraveyard(lots, 400, 600)
    // No two gravestones overlap.
    for (const a of layout.tombstones)
      for (const b of layout.tombstones)
        if (a.id < b.id) expect(Math.abs(a.x - b.x) >= a.w || Math.abs(a.y - b.y) >= a.h).toBe(true)
    const hill = layout.hill!
    expect(layout.height).toBeGreaterThanOrEqual(hill.cy + hill.ry - 1)
    for (const t of layout.tombstones) {
      const nx = (t.x - hill.cx) / hill.rx
      const ny = (t.y - hill.cy) / hill.ry
      expect(nx * nx + ny * ny).toBeLessThanOrEqual(1)
    }
  })
})
