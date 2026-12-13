// Amount and time formatting for the trade sheet and flag result. Pure, tested.

/** "1234500" with 6 decimals -> "1.2345". Exact: no floating point on base units. */
export function fromBaseUnits(raw: string, decimals: number, maxFraction = 6): string {
  if (!/^\d+$/.test(raw)) return '0'
  const padded = raw.padStart(decimals + 1, '0')
  const whole = padded.slice(0, padded.length - decimals) || '0'
  let frac = decimals ? padded.slice(-decimals) : ''
  frac = frac.slice(0, maxFraction).replace(/0+$/, '')
  return `${BigInt(whole).toLocaleString('en-US')}${frac ? `.${frac}` : ''}`
}

/** "0.05" SOL with 9 decimals -> "50000000". Rejects bad input with null. */
export function toBaseUnits(amount: string, decimals: number): string | null {
  const s = amount.trim()
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null
  const [whole, frac = ''] = s.split('.')
  if (frac.length > decimals) return null
  const raw = BigInt((whole || '0') + frac.padEnd(decimals, '0'))
  return raw > 0n ? raw.toString() : null
}

/** A share of a raw balance, rounded down: percentOf("1001", 50) -> "500". */
export function percentOf(raw: string, pct: number): string {
  if (!/^\d+$/.test(raw)) return '0'
  return ((BigInt(raw) * BigInt(Math.round(pct * 100))) / 10000n).toString()
}

export function formatUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (Math.abs(v) >= 1000) return `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  if (Math.abs(v) >= 1) return `$${v.toFixed(2)}`
  return `$${v.toPrecision(2)}`
}

export function formatPct(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v.toFixed(digits)}%`
}

/** Milliseconds to "0.42 s" / "3.1 s"; null means we did not observe it. */
export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return 'not observed'
  return ms < 1000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`
}

/** Seconds between two ISO times, for "alert to exit in 21 s". */
export function secondsBetween(fromIso: string | null | undefined, to: Date): number | null {
  if (!fromIso) return null
  const t = Date.parse(fromIso)
  if (Number.isNaN(t)) return null
  return Math.max(0, Math.round((to.getTime() - t) / 1000))
}

export function shortAddress(a: string, n = 4): string {
  return a.length > n * 2 + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a
}

/** Building id "solana:<pool>" -> pool address. */
export function poolOf(buildingId: string): string {
  return buildingId.startsWith('solana:') ? buildingId.slice(7) : buildingId
}
