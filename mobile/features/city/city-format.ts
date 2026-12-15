// Number formats for cards and labels. Uses a true minus sign (−), as on the art board.
const MINUS = '−'

export function formatUsd(value: number) {
  const abs = Math.abs(value)
  const sign = value < 0 ? MINUS : ''
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(1)}B`
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`
  return `${sign}$${abs.toFixed(0)}`
}

export function formatPct(value: number, digits = 0) {
  const sign = value < 0 ? MINUS : value > 0 ? '+' : ''
  return `${sign}${Math.abs(value).toFixed(digits)}%`
}

export function formatLifespan(seconds: number) {
  const totalMinutes = Math.floor(seconds / 60)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function formatAgo(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.round(minutes / 60)} h ago`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** When a gravestone fell, in UTC so it matches the transaction. */
export function fellAt(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'time unknown'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

/** Evidence for a gravestone: the remove transaction, else the pool itself. */
export function tombstoneLink(t: { id: string; tx: string | null }) {
  if (t.tx) return { label: 'Transaction', url: `https://solscan.io/tx/${t.tx}` }
  return { label: 'Pool', url: `https://solscan.io/account/${t.id.slice(t.id.indexOf(':') + 1)}` }
}
