import snapshotMock from '@mocks/snapshot.json'
import streamMock from '@mocks/stream-events.json'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useReducer, useState } from 'react'
import { applyEvent, cityFromSnapshot, resyncFromSnapshot } from './city-events'
import { connectCityStream, streamUrl } from './city-stream'
import { CitySnapshot, CityState, StreamEvent } from './city-types'
import { demoBuildings, demoTombstones, seededRandom } from './demo-city'

// Set EXPO_PUBLIC_API_URL (for example in mobile/.env) to use Seat B's backend.
// Without it the app runs on the contract mocks plus demo filler.
export const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '')

export type DataSource = 'live' | 'demo' | 'server-mock'

type Action =
  | { type: 'reset'; city: CityState }
  | { type: 'resync'; snapshot: CitySnapshot }
  | { type: 'event'; event: StreamEvent; nowMs: number }

function reducer(state: CityState | null, action: Action): CityState | null {
  if (action.type === 'reset') return action.city
  if (action.type === 'resync') return resyncFromSnapshot(state, action.snapshot)
  return state ? applyEvent(state, action.event, action.nowMs) : state
}

export function useCity(): {
  city: CityState | null
  source: DataSource
  streaming: boolean
  error: Error | null
} {
  const source: DataSource = API_URL ? 'live' : 'demo'
  const [city, dispatch] = useReducer(reducer, null)
  const [streaming, setStreaming] = useState(false)

  const live = useQuery({
    queryKey: ['city-snapshot', API_URL],
    enabled: source === 'live',
    // With the stream up the snapshot is only a resync; without it, it is the only feed.
    refetchInterval: streaming ? 60_000 : 15_000,
    queryFn: async () => {
      const res = await fetch(`${API_URL}/v1/city/snapshot`)
      if (!res.ok) throw new Error(`Snapshot request failed (${res.status})`)
      return (await res.json()) as CitySnapshot
    },
  })

  // Live: each snapshot resyncs the city; the stream moves it in between.
  useEffect(() => {
    if (live.data) dispatch({ type: 'resync', snapshot: live.data })
  }, [live.data])

  const { refetch } = live
  useEffect(() => {
    if (source !== 'live' || !API_URL) return
    return connectCityStream({
      url: streamUrl(API_URL),
      onEvent: (event) => dispatch({ type: 'event', event, nowMs: Date.now() }),
      onHello: (reconnect) => {
        if (reconnect) void refetch()
      },
      onStatus: setStreaming,
    })
  }, [source, refetch])

  // Demo: contract mocks plus filler, then the mock stream replayed with fresh timestamps.
  useEffect(() => {
    if (source !== 'demo') return
    const now = Date.now()
    dispatch({ type: 'reset', city: cityFromSnapshot(demoSnapshot(now)) })

    const timers: ReturnType<typeof setTimeout>[] = []
    ;(streamMock as unknown as StreamEvent[]).forEach((event, i) => {
      timers.push(
        setTimeout(
          () => {
            const at = Date.now()
            dispatch({ type: 'event', event: restamp(event, at), nowMs: at })
          },
          4000 * (i + 1),
        ),
      )
    })

    // Demo trades: a few windows switch on every couple of seconds.
    const rand = seededRandom(now)
    const ids = demoSnapshot(now)
      .buildings.filter((b) => b.status !== 'scaffolding' && !b.is_stock)
      .map((b) => b.id)
    const trades = setInterval(() => {
      const at = Date.now()
      const id = ids[Math.floor(rand() * ids.length)]
      const event: StreamEvent = {
        type: 'trades',
        building_id: id,
        count: 1 + Math.floor(rand() * 4),
        ts: new Date(at).toISOString(),
      }
      dispatch({ type: 'event', event, nowMs: at })
    }, 1500)

    return () => {
      timers.forEach(clearTimeout)
      clearInterval(trades)
    }
  }, [source])

  // The server answers with its mocks until it has a CoinGecko key: say so, never call it live.
  const shown: DataSource = source === 'live' && live.data?.source === 'mock' ? 'server-mock' : source
  return { city, source: shown, streaming, error: (live.error as Error | null) ?? null }
}

// EXPO_PUBLIC_DEMO_EXTRA=1500 fills the demo city with extra buildings for testing.
const DEMO_EXTRA = Math.max(0, Math.min(5000, Number(process.env.EXPO_PUBLIC_DEMO_EXTRA) || 0))

export function demoSnapshot(nowMs: number): CitySnapshot {
  const mock = snapshotMock as unknown as CitySnapshot
  return {
    ...mock,
    generated_at: new Date(nowMs).toISOString(),
    buildings: [...mock.buildings, ...demoBuildings(nowMs, 7, DEMO_EXTRA)],
    tombstones: [...mock.tombstones, ...demoTombstones(nowMs)],
  }
}

function restamp(event: StreamEvent, atMs: number): StreamEvent {
  const ts = new Date(atMs).toISOString()
  // The demo tells the whole story on one building: the one that cracks is the one that falls.
  if (event.type === 'collapse') {
    const crack = (streamMock as unknown as StreamEvent[]).find((e) => e.type === 'crack')
    if (crack && crack.type === 'crack') {
      const id = crack.building_id
      const symbol = (snapshotMock as unknown as CitySnapshot).buildings.find((b) => b.id === id)?.symbol
      return {
        ...event,
        building_id: id,
        ts,
        tombstone: { ...event.tombstone, id, ...(symbol ? { symbol } : {}), collapsed_at: ts },
      }
    }
  }
  return { ...event, ts }
}
