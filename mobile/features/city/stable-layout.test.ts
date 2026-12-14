import { describe, expect, it } from 'vitest'
import { stableLayoutBuildings } from './city-layout'
import { Building } from './city-types'

const mk = (i: number, mcap = 1e6 * (i + 1), liq = 1e5): Building =>
  ({
    id: `solana:P${i}`,
    token_mint: `M${i}`,
    symbol: `T${i}`,
    name: `T${i}`,
    district: 'outskirts',
    status: 'alive',
    mcap_usd: mcap,
    liquidity_usd: liq,
    change_24h_pct: 0,
    trades_5m: 0,
    is_stock: false,
  }) as unknown as Building

const pos = (l: { buildings: { id: string; x: number; y: number }[] }) =>
  Object.fromEntries(l.buildings.map((b) => [b.id, `${b.x},${b.y}`]))

describe('stable layout', () => {
  const city = Array.from({ length: 20 }, (_, i) => mk(i))
  const first = stableLayoutBuildings(null, 'outskirts', city, 400, 700)

  it('a rise never moves the neighbours', () => {
    const next = stableLayoutBuildings(first.state, 'outskirts', [...city, mk(99, 5e4)], 400, 700)
    const before = pos(first.layout)
    const after = pos(next.layout)
    for (const id of Object.keys(before)) expect(after[id]).toBe(before[id])
    expect(after['solana:P99']).toBeDefined()
  })

  it('a fall leaves a gap and nobody moves', () => {
    const next = stableLayoutBuildings(first.state, 'outskirts', city.slice(1), 400, 700)
    const before = pos(first.layout)
    for (const [id, p] of Object.entries(pos(next.layout))) expect(p).toBe(before[id])
  })

  it('a newcomer takes the gap a fallen building left, inside its footprint', () => {
    const fallen = stableLayoutBuildings(
      first.state,
      'outskirts',
      city.filter((b) => b.id !== 'solana:P5'),
      400,
      700,
    )
    const risen = stableLayoutBuildings(
      fallen.state,
      'outskirts',
      [...city.filter((b) => b.id !== 'solana:P5'), mk(77, 5e4, 1e3)],
      400,
      700,
    )
    const gone = first.layout.buildings.find((b) => b.id === 'solana:P5')!
    const nu = risen.layout.buildings.find((b) => b.id === 'solana:P77')!
    expect(nu.y).toBe(gone.y)
    expect(nu.x - nu.w).toBeGreaterThanOrEqual(gone.x - gone.w - 0.01)
    expect(nu.x + nu.d).toBeLessThanOrEqual(gone.x + gone.d + 10.01)
  })

  it('newcomers never overlap anyone in their row', () => {
    let s = first
    let list = city
    for (let i = 0; i < 5; i++) {
      list = [...list, mk(200 + i, 3e4)]
      s = stableLayoutBuildings(s.state, 'outskirts', list, 400, 700)
    }
    const rows = new Map<number, { l: number; r: number }[]>()
    for (const b of s.layout.buildings) rows.set(b.y, [...(rows.get(b.y) ?? []), { l: b.x - b.w, r: b.x + b.d }])
    for (const spans of rows.values()) {
      spans.sort((a, b) => a.l - b.l)
      for (let i = 1; i < spans.length; i++) expect(spans[i].l).toBeGreaterThanOrEqual(spans[i - 1].r - 0.01)
    }
  })

  it('lays out afresh on a district switch, a resize, or a lot of growth', () => {
    expect(stableLayoutBuildings(first.state, 'downtown', city, 400, 700).state.added).toBe(0)
    expect(stableLayoutBuildings(first.state, 'outskirts', city, 500, 700).state.added).toBe(0)
    const many = [...city, ...Array.from({ length: 10 }, (_, i) => mk(300 + i))]
    expect(stableLayoutBuildings(first.state, 'outskirts', many, 400, 700).state.baseCount).toBe(30)
  })
})
