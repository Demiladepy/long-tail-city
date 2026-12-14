import checkMock from '@mocks/building-check.json'
import { useQuery } from '@tanstack/react-query'
import { formatUsd, shortAddress } from '@/features/wallet/wallet-format'
import { API_URL } from './city-data'

// GET /v1/building/:id/check (docs/API.md "Check card").

export type Authority = 'revoked' | 'active' | 'unknown'
export type Verdict = 'pass' | 'caution' | 'blocked'

export interface LifeExpectancy {
  horizon_hours: number
  observed_survival_pct: number
  sample_size: number
  since: string
  basis: string[] | string
  note: string
}

export interface CheckCard {
  building_id: string
  symbol: string
  name: string
  pool: string
  token_mint: string
  checked_at: string
  liquidity_usd: number
  pool_age_hours: number | null
  trades_24h: number | null
  unique_traders_24h: number | null
  volume_24h_usd: number | null
  mint_authority: Authority
  freeze_authority: Authority
  authority_source: 'coingecko' | 'chain' | null
  holders_count: number | null
  top10_holders_pct: number | null
  top_holders: { address: string; label: string | null; percentage: number }[]
  insight: { title: string; description: string; posted_at: string } | null
  verdict: Verdict
  label: 'Sturdy' | 'Watch' | 'Fragile'
  reasons: string[]
  life_expectancy: LifeExpectancy | null
  disclaimer: string
  attribution: string
  source?: 'live' | 'mock'
}

export function useCheckCard(buildingId: string | undefined) {
  return useQuery({
    queryKey: ['building-check', buildingId],
    enabled: Boolean(buildingId),
    staleTime: 30_000,
    retry: 1,
    queryFn: async (): Promise<CheckCard> => {
      // Demo mode: the contract mock, labelled as such on screen.
      if (!API_URL) return { ...(checkMock as unknown as CheckCard), building_id: buildingId!, source: 'mock' }
      const res = await fetch(`${API_URL}/v1/building/${encodeURIComponent(buildingId!)}/check`)
      const body = (await res.json().catch(() => ({}))) as CheckCard & { error?: string }
      if (!res.ok) throw new Error(body.error ?? `The check card could not load (${res.status}).`)
      return body
    },
  })
}

export const VERDICT_SHAPE: Record<Verdict, string> = { pass: '■', caution: '▲', blocked: '✕' }

const AUTHORITY: Record<Authority, string> = { revoked: 'Revoked', active: 'Active', unknown: 'Not confirmed' }

export function formatAge(hours: number | null) {
  if (hours == null) return '—'
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return `${Math.floor(hours)} h`
  return `${Math.floor(hours / 24)} days`
}

const count = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US'))

/** The facts rows, in the order the card shows them. Missing data reads "—", never a made-up value. */
export function checkFacts(c: CheckCard): { label: string; value: string; warn?: boolean }[] {
  return [
    { label: 'Liquidity', value: formatUsd(c.liquidity_usd), warn: c.liquidity_usd < 10_000 },
    { label: 'Pool age', value: formatAge(c.pool_age_hours), warn: c.pool_age_hours != null && c.pool_age_hours < 24 },
    { label: 'Trades, 24 h', value: count(c.trades_24h) },
    { label: 'Unique traders, 24 h', value: count(c.unique_traders_24h) },
    { label: 'Volume, 24 h', value: c.volume_24h_usd == null ? '—' : formatUsd(c.volume_24h_usd) },
    { label: 'Mint authority', value: AUTHORITY[c.mint_authority], warn: c.mint_authority !== 'revoked' },
    { label: 'Freeze authority', value: AUTHORITY[c.freeze_authority], warn: c.freeze_authority !== 'revoked' },
    { label: 'Holders', value: count(c.holders_count) },
    {
      label: 'Top 10 holders own',
      value: c.top10_holders_pct == null ? '—' : `${Math.round(c.top10_holders_pct)}%`,
      warn: c.top10_holders_pct != null && c.top10_holders_pct > 50,
    },
  ]
}

/** A statistic with its basis, never a prediction or a countdown. */
export function lifeLine(l: LifeExpectancy | null): { headline: string; basis: string } {
  if (!l) {
    return {
      headline: 'Life expectancy: not enough similar tokens recorded yet.',
      basis: 'We show it only once enough similar pools have been seen to make the number meaningful.',
    }
  }
  const basis = Array.isArray(l.basis) ? l.basis.map((b) => b.replace(/_/g, ' ')).join(', ') : l.basis
  return {
    headline: `${Math.round(l.observed_survival_pct)}% of similar tokens survived ${l.horizon_hours} hours.`,
    basis: `Based on ${l.sample_size.toLocaleString('en-US')} similar pools seen since ${l.since.slice(0, 10)} (${basis}). A statistic, not a prediction.`,
  }
}

export function holderLine(h: CheckCard['top_holders'][number]) {
  return { who: h.label ?? shortAddress(h.address), pct: `${h.percentage.toFixed(1)}%` }
}
