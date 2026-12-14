import checkMock from '@mocks/building-check.json'
import { describe, expect, it } from 'vitest'
import { CheckCard, checkFacts, formatAge, holderLine, lifeLine, VERDICT_SHAPE } from './check-card'

const card = checkMock as unknown as CheckCard

describe('check card', () => {
  it('the mock follows the contract the screen reads', () => {
    expect(card.label).toBe('Sturdy')
    expect(card.reasons.length).toBeGreaterThan(0)
    expect(card.attribution).toBe('Powered by CoinGecko API')
    expect(card.disclaimer).toMatch(/not financial advice/)
  })

  it('facts show missing data as a dash and flag risky values', () => {
    const facts = checkFacts({
      ...card,
      trades_24h: null,
      mint_authority: 'active',
      top10_holders_pct: 72,
      liquidity_usd: 8000,
    })
    const byLabel = Object.fromEntries(facts.map((f) => [f.label, f]))
    expect(byLabel['Trades, 24 h'].value).toBe('—')
    expect(byLabel['Mint authority']).toMatchObject({ value: 'Active', warn: true })
    expect(byLabel['Freeze authority']).toMatchObject({ value: 'Revoked', warn: false })
    expect(byLabel['Top 10 holders own']).toMatchObject({ value: '72%', warn: true })
    expect(byLabel['Liquidity'].warn).toBe(true)
    expect(
      checkFacts({ ...card, freeze_authority: 'unknown' }).find((f) => f.label === 'Freeze authority')?.value,
    ).toBe('Not confirmed')
  })

  it('ages read in minutes, hours or days', () => {
    expect(formatAge(0.25)).toBe('15 min')
    expect(formatAge(31)).toBe('31 h')
    expect(formatAge(100)).toBe('4 days')
    expect(formatAge(null)).toBe('—')
  })

  it('life expectancy is a statistic with its basis and sample size, never a countdown', () => {
    const l = lifeLine({
      horizon_hours: 24,
      observed_survival_pct: 31,
      sample_size: 2140,
      since: '2026-12-10T00:00:00Z',
      basis: ['pool_age', 'liquidity', 'mint_authority'],
      note: '',
    })
    expect(l.headline).toBe('31% of similar tokens survived 24 hours.')
    expect(l.basis).toContain('2,140 similar pools seen since 2026-12-10')
    expect(l.basis).toContain('pool age, liquidity, mint authority')
    expect(l.basis).toContain('not a prediction')
    expect(lifeLine(null).headline).toMatch(/not enough similar tokens/)
  })

  it('holders show their label, else a short address', () => {
    expect(
      holderLine({ address: 'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w', label: null, percentage: 31.0041 }),
    ).toEqual({ who: 'u6PJ…Xq2w', pct: '31.0%' })
    expect(holderLine({ address: 'x', label: 'Raydium', percentage: 2 }).who).toBe('Raydium')
  })

  it('each verdict has its own shape, not only a colour', () => {
    expect(new Set(Object.values(VERDICT_SHAPE)).size).toBe(3)
  })
})

describe('life expectancy with median and track record', () => {
  it('adds the median and, once earned, the track record', () => {
    const l = lifeLine({
      horizon_hours: 24,
      observed_survival_pct: 31,
      sample_size: 2140,
      since: '2026-12-10T00:00:00Z',
      basis: ['new Solana pools'],
      note: '',
      median_hours: 9,
      track_record: { below_pct: 20, died_within_24h_pct: 84, resolved: 120 },
    })
    expect(l.headline).toBe('31% of similar tokens survived 24 hours. Pools like this lived a median of 9h.')
    expect(l.basis).toContain('of pools we put under 20%, 84% died within 24 hours (120 resolved)')
    expect(l.basis).toContain('A statistic, not a prediction.')
  })
})
