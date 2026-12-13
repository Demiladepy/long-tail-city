// Truthful light: the Stock District goes dark outside US market hours.
// Regular session, 09:30 to 16:00 New York time, Monday to Friday.
// Exchange holidays are not handled yet.

// US daylight saving: second Sunday of March to first Sunday of November, 2:00 local.
function nthSundayUtc(year: number, month: number, n: number) {
  const first = new Date(Date.UTC(year, month, 1))
  const firstSunday = 1 + ((7 - first.getUTCDay()) % 7)
  return Date.UTC(year, month, firstSunday + (n - 1) * 7)
}

export function newYorkOffsetHours(date: Date) {
  const year = date.getUTCFullYear()
  // 2:00 EST = 07:00 UTC; 2:00 EDT = 06:00 UTC.
  const dstStart = nthSundayUtc(year, 2, 2) + 7 * 3600_000
  const dstEnd = nthSundayUtc(year, 10, 1) + 6 * 3600_000
  const t = date.getTime()
  return t >= dstStart && t < dstEnd ? -4 : -5
}

export function isUsMarketOpen(date: Date) {
  const local = new Date(date.getTime() + newYorkOffsetHours(date) * 3600_000)
  const day = local.getUTCDay()
  if (day === 0 || day === 6) return false
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60
}
