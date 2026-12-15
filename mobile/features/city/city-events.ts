import { CitySnapshot, CityState, DistrictId, StreamEvent } from './city-types'

// Trades older than this no longer light a window (the art board's 20 s fade).
export const TRADE_MEMORY_MS = 20_000

export function cityFromSnapshot(snapshot: CitySnapshot): CityState {
  const buildings: CityState['buildings'] = {}
  for (const building of snapshot.buildings) buildings[building.id] = building
  return {
    generatedAt: snapshot.generated_at,
    districts: snapshot.districts,
    buildings,
    order: snapshot.buildings.map((b) => b.id),
    tombstones: snapshot.tombstones,
    trades: {},
    cracks: {},
    graduated: {},
    rose: {},
    fell: {},
    falling: {},
  }
}

// A fresh snapshot while the stream is running: take the server's buildings and numbers, but keep
// what the stream told us (lit windows, crack details, recent rises, falls, graduations) so a
// resync never wipes the city's motion. A building the stream already buried stays buried.
export function resyncFromSnapshot(state: CityState | null, snapshot: CitySnapshot): CityState {
  const fresh = cityFromSnapshot(snapshot)
  if (!state) return fresh
  const buildings: CityState['buildings'] = {}
  const order: string[] = []
  for (const id of fresh.order) {
    if (state.fell[id]) continue
    buildings[id] = fresh.buildings[id]
    order.push(id)
  }
  const cracks: CityState['cracks'] = {}
  for (const [id, info] of Object.entries(state.cracks)) {
    if (buildings[id]?.status === 'cracking') cracks[id] = info
  }
  const known = new Set(fresh.tombstones.map((t) => t.id))
  return {
    ...fresh,
    buildings,
    order,
    tombstones: [...fresh.tombstones, ...state.tombstones.filter((t) => !known.has(t.id))],
    trades: state.trades,
    cracks,
    graduated: state.graduated,
    rose: state.rose,
    fell: state.fell,
    // Keep a falling building only while its fall can still be on screen.
    falling: Object.fromEntries(
      Object.entries(state.falling).filter(([id]) => Date.now() - Date.parse(state.fell[id] ?? '') < 60_000),
    ),
  }
}

// Applies one stream event. Pure: returns a new state and never mutates the old one.
export function applyEvent(state: CityState, event: StreamEvent, nowMs: number = Date.parse(event.ts)): CityState {
  switch (event.type) {
    case 'trades': {
      if (!state.buildings[event.building_id]) return state
      const recent = (state.trades[event.building_id] ?? []).filter((t) => nowMs - t < TRADE_MEMORY_MS)
      const added = Array.from({ length: Math.max(0, event.count) }, () => nowMs)
      return { ...state, trades: { ...state.trades, [event.building_id]: [...recent, ...added] } }
    }
    case 'rise': {
      const { building } = event
      const exists = Boolean(state.buildings[building.id])
      return {
        ...state,
        buildings: { ...state.buildings, [building.id]: building },
        order: exists ? state.order : [...state.order, building.id],
        rose: { ...state.rose, [building.id]: event.ts },
      }
    }
    case 'crack': {
      const building = state.buildings[event.building_id]
      if (!building) return state
      const { type: _type, building_id: _id, ...info } = event
      return {
        ...state,
        buildings: { ...state.buildings, [building.id]: { ...building, status: 'cracking' } },
        cracks: { ...state.cracks, [building.id]: info },
      }
    }
    case 'collapse': {
      const { [event.building_id]: gone, ...buildings } = state.buildings
      const alreadyBuried = state.tombstones.some((t) => t.id === event.tombstone.id)
      return {
        ...state,
        buildings,
        falling: gone ? { ...state.falling, [gone.id]: { ...gone, status: 'collapsed' } } : state.falling,
        order: state.order.filter((id) => id !== event.building_id),
        tombstones: alreadyBuried ? state.tombstones : [...state.tombstones, event.tombstone],
        fell: { ...state.fell, [event.building_id]: event.ts },
      }
    }
    case 'graduate': {
      // A graduation moves the building up. It is never a crack or a collapse.
      const building = state.buildings[event.building_id]
      if (!building) return state
      const status = building.status === 'scaffolding' ? 'alive' : building.status
      return {
        ...state,
        buildings: { ...state.buildings, [building.id]: { ...building, status, current_pool: event.to_pool } },
        graduated: { ...state.graduated, [building.id]: event.ts },
      }
    }
    case 'price': {
      const building = state.buildings[event.building_id]
      if (!building) return state
      return {
        ...state,
        buildings: {
          ...state.buildings,
          [building.id]: { ...building, mcap_usd: event.mcap_usd, change_24h_pct: event.change_24h_pct },
        },
      }
    }
  }
}

// The district the app opens on: Downtown, unless it is nearly empty and another has more to show.
export function openingDistrict(state: CityState | null): DistrictId {
  const count = { downtown: 0, stocks: 0, outskirts: 0 }
  for (const id of state?.order ?? []) {
    const d = state!.buildings[id]?.district
    if (d && d in count) count[d as keyof typeof count]++
  }
  if (count.downtown >= 5) return 'downtown'
  const fullest = (['downtown', 'stocks', 'outskirts'] as const).reduce((a, b) => (count[b] > count[a] ? b : a))
  return fullest
}

// Counts for the footer line: "Last hour ▲ 3 rose · ▼ 1 fell · 2 graduated".
// The snapshot's own times count too, so the line is right from the first second, not only for
// what the stream has told us since the app opened.
export function lastHourCounts(state: CityState, nowMs: number) {
  const hourAgo = nowMs - 60 * 60 * 1000
  const recent = (ts: string | null | undefined) => {
    const t = Date.parse(ts ?? '')
    return t >= hourAgo && t <= nowMs
  }
  const within = (record: Record<string, string>) => Object.keys(record).filter((id) => recent(record[id]))
  const rose = new Set(within(state.rose))
  for (const id of state.order) if (recent(state.buildings[id]?.pool_created_at)) rose.add(id)
  const fell = new Set(within(state.fell))
  for (const t of state.tombstones) if (recent(t.collapsed_at)) fell.add(t.id)
  return { rose: rose.size, fell: fell.size, graduated: within(state.graduated).length }
}
