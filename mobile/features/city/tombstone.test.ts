import { describe, expect, it } from 'vitest'
import { fellAt, tombstoneLink } from './city-format'

describe('gravestone record', () => {
  it('shows when it fell, in UTC', () => {
    expect(fellAt('2026-12-15T12:07:43.454Z')).toBe('15 Dec 12:07 UTC')
    expect(fellAt('nope')).toBe('time unknown')
  })
  it('links the remove transaction, else the pool', () => {
    expect(tombstoneLink({ id: 'solana:POOL1', tx: 'TX1' })).toEqual({
      label: 'Transaction',
      url: 'https://solscan.io/tx/TX1',
    })
    expect(tombstoneLink({ id: 'solana:POOL1', tx: null })).toEqual({
      label: 'Pool',
      url: 'https://solscan.io/account/POOL1',
    })
  })
})
