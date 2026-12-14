import { HapticEvent, motion } from '@theme'
import { CityState } from './city-types'

// Event animations, driven only by the event timestamps the city already keeps
// (rose, cracks, fell, graduated) and the clock. Pure, so the painter can ask
// "where is this building in its animation now?" on any frame.
// Art board: everything eases out; no spring, bounce or overshoot.

export const RISE_MS = 900
export const CRACK_MS = 700
export const COLLAPSE_MS = motion.collapseMs // the fall
export const RUBBLE_MS = motion.collapseStillnessMs // stillness before only the tombstone remains
export const GRADUATION_MS = motion.graduationMs

export interface BuildingMotion {
  /** 0 → 1 while the building grows out of the ground. */
  rise: number | null
  /** 0 → 1 while the crack spreads and the lean sets in. */
  crack: number | null
  /** 0 → 1 while the building falls. 1 = rubble. */
  fall: number | null
  /** 0 → 1 while the scaffolding drops away and the beacon lights. */
  graduate: number | null
}

export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)

function progress(tsIso: string | undefined, durationMs: number, nowMs: number): number | null {
  if (!tsIso) return null
  const t = Date.parse(tsIso)
  if (!Number.isFinite(t)) return null
  const p = (nowMs - t) / durationMs
  if (p < 0) return 0
  return p >= 1 ? null : p
}

/** Where a building is in each animation right now. `null` means not animating (show the end state). */
export function buildingMotion(id: string, city: CityState, nowMs: number, reduceMotion = false): BuildingMotion {
  if (reduceMotion) return { rise: null, crack: null, fall: null, graduate: null }
  return {
    rise: progress(city.rose[id], RISE_MS, nowMs),
    crack: progress(city.cracks[id]?.ts, CRACK_MS, nowMs),
    fall: progress(city.fell[id], COLLAPSE_MS, nowMs),
    graduate: progress(city.graduated[id], GRADUATION_MS, nowMs),
  }
}

/** A fallen building stays as rubble for a short stillness, then only its tombstone remains. */
export function isBuried(id: string, city: CityState, nowMs: number) {
  const fell = city.fell[id]
  return fell != null && nowMs - Date.parse(fell) > COLLAPSE_MS + RUBBLE_MS
}

/** Is any building mid-animation? The screen then draws at animation pace instead of its idle tick. */
export function anyAnimating(city: CityState, nowMs: number) {
  const recent = (rec: Record<string, string>, ms: number) =>
    Object.values(rec).some((ts) => {
      const d = nowMs - Date.parse(ts)
      return d >= 0 && d < ms
    })
  return (
    recent(city.rose, RISE_MS) ||
    recent(city.fell, COLLAPSE_MS) ||
    recent(city.graduated, GRADUATION_MS) ||
    Object.values(city.cracks).some((c) => {
      const d = nowMs - Date.parse(c.ts)
      return d >= 0 && d < CRACK_MS
    })
  )
}

/**
 * Haptics for events on the user's own block (held or watched buildings), per the haptics map:
 * crack → REJECT, collapse → REJECT, graduation → CONFIRM. Ambient city events never buzz.
 * Only events new since the last state and recent (not a resync replaying old history).
 */
export function blockHaptics(
  prev: CityState | null,
  next: CityState,
  myIds: ReadonlySet<string>,
  nowMs: number,
  freshMs = 10_000,
): HapticEvent[] {
  if (!prev || myIds.size === 0) return []
  const fresh = (ts: string) => nowMs - Date.parse(ts) < freshMs
  const out: HapticEvent[] = []
  for (const [id, c] of Object.entries(next.cracks)) {
    if (myIds.has(id) && !prev.cracks[id] && fresh(c.ts)) out.push('crackOnBlock')
  }
  for (const [id, ts] of Object.entries(next.fell)) {
    if (myIds.has(id) && !prev.fell[id] && fresh(ts)) out.push('collapseOnBlock')
  }
  for (const [id, ts] of Object.entries(next.graduated)) {
    if (myIds.has(id) && !prev.graduated[id] && fresh(ts)) out.push('graduatedOnBlock')
  }
  return out
}

/** Ids of buildings mid-animation right now, sorted (a stable key for re-recording). */
export function animatingIds(city: CityState, nowMs: number): string[] {
  const ids = new Set<string>()
  const add = (rec: Record<string, string>, ms: number) => {
    for (const [id, ts] of Object.entries(rec)) {
      const d = nowMs - Date.parse(ts)
      if (d >= 0 && d < ms) ids.add(id)
    }
  }
  add(city.rose, RISE_MS)
  add(city.fell, COLLAPSE_MS)
  add(city.graduated, GRADUATION_MS)
  for (const [id, c] of Object.entries(city.cracks)) {
    const d = nowMs - Date.parse(c.ts)
    if (d >= 0 && d < CRACK_MS) ids.add(id)
  }
  return [...ids].sort()
}
