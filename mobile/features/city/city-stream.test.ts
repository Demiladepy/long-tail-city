import snapshotMock from '@mocks/snapshot.json'
import streamMock from '@mocks/stream-events.json'
import { describe, expect, it } from 'vitest'
import { applyEvent, cityFromSnapshot, resyncFromSnapshot } from './city-events'
import { backoffMs, connectCityStream, parseStreamMessage, streamUrl } from './city-stream'
import { CitySnapshot, StreamEvent } from './city-types'

const snapshot = snapshotMock as unknown as CitySnapshot
const events = streamMock as unknown as StreamEvent[]
const byType = <T extends StreamEvent['type']>(type: T) =>
  events.find((e) => e.type === type) as Extract<StreamEvent, { type: T }>

describe('stream messages', () => {
  it('builds the ws url from the api url', () => {
    expect(streamUrl('https://api.example.com/')).toBe('wss://api.example.com/v1/city/stream')
    expect(streamUrl('http://10.0.2.2:3000')).toBe('ws://10.0.2.2:3000/v1/city/stream')
  })

  it('accepts every contract event and hello, drops anything else', () => {
    for (const e of events) expect(parseStreamMessage(JSON.stringify(e))).toEqual(e)
    expect(parseStreamMessage(JSON.stringify({ type: 'hello', source: 'live' }))).toBe('hello')
    expect(parseStreamMessage('not json')).toBeNull()
    expect(parseStreamMessage(JSON.stringify({ type: 'explode', building_id: 'x', ts: 't' }))).toBeNull()
    expect(parseStreamMessage(JSON.stringify({ type: 'crack', ts: 't' }))).toBeNull()
    expect(parseStreamMessage(JSON.stringify({ type: 'rise', ts: 't', building: {} }))).toBeNull()
  })

  it('backs off 1 s, 2 s, 4 s … up to 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
  })
})

describe('connectCityStream', () => {
  function harness() {
    const sockets: {
      onopen: null
      onmessage: ((e: { data: unknown }) => void) | null
      onclose: (() => void) | null
      onerror: null
      close: () => void
      closed: boolean
    }[] = []
    const timers: { f: () => void; ms: number }[] = []
    const got: StreamEvent[] = []
    const hellos: boolean[] = []
    const status: boolean[] = []
    const stop = connectCityStream({
      url: 'ws://x/v1/city/stream',
      onEvent: (e) => got.push(e),
      onHello: (r) => hellos.push(r),
      onStatus: (u) => status.push(u),
      makeSocket: () => {
        const s: (typeof sockets)[number] = {
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          closed: false,
          close() {
            s.closed = true
            s.onclose?.()
          },
        }
        sockets.push(s)
        return s
      },
      setTimer: (f, ms) => timers.push({ f, ms }),
      clearTimer: () => {},
    })
    const send = (i: number, m: unknown) => sockets[i].onmessage?.({ data: JSON.stringify(m) })
    return { sockets, timers, got, hellos, status, stop, send }
  }

  it('passes events through and resyncs only on a reconnect', () => {
    const h = harness()
    h.send(0, { type: 'hello', source: 'live' })
    h.send(0, byType('crack'))
    expect(h.got).toEqual([byType('crack')])
    expect(h.hellos).toEqual([false])
    h.sockets[0].onclose?.()
    expect(h.status).toEqual([true, false])
    expect(h.timers[0].ms).toBe(1000)
    h.timers[0].f()
    h.send(1, { type: 'hello', source: 'live' })
    expect(h.hellos).toEqual([false, true])
    h.stop()
  })

  it('grows the wait while the server stays down, and stops cleanly', () => {
    const h = harness()
    h.sockets[0].onclose?.()
    h.timers[0].f()
    h.sockets[1].onclose?.()
    expect(h.timers.map((t) => t.ms)).toEqual([1000, 2000])
    h.timers[1].f()
    h.stop()
    expect(h.sockets[2].closed).toBe(true)
    expect(h.timers).toHaveLength(2) // no retry after stop
  })
})

describe('resyncFromSnapshot', () => {
  it('takes the server numbers but keeps lit windows, cracks and the last-hour record', () => {
    const crack = byType('crack')
    const trades = byType('trades')
    let city = applyEvent(cityFromSnapshot(snapshot), crack, Date.parse(crack.ts))
    city = applyEvent(city, trades, Date.parse(trades.ts))
    const fresh: CitySnapshot = {
      ...snapshot,
      buildings: snapshot.buildings.map((b) =>
        b.id === crack.building_id ? { ...b, status: 'cracking', liquidity_usd: 1 } : b,
      ),
    }
    const next = resyncFromSnapshot(city, fresh)
    expect(next.buildings[crack.building_id].liquidity_usd).toBe(1)
    expect(next.cracks[crack.building_id]).toBeDefined()
    expect(next.trades[trades.building_id]).toEqual(city.trades[trades.building_id])
  })

  it('drops crack details the server no longer reports, and keeps buried buildings buried', () => {
    const crack = byType('crack')
    const collapse = byType('collapse')
    let city = applyEvent(cityFromSnapshot(snapshot), crack)
    city = applyEvent(city, collapse)
    const recovered: CitySnapshot = {
      ...snapshot,
      tombstones: [],
      buildings: snapshot.buildings.map((b) => (b.id === crack.building_id ? { ...b, status: 'alive' } : b)),
    }
    const next = resyncFromSnapshot(city, recovered)
    expect(next.cracks[crack.building_id]).toBeUndefined() // the server says alive again
    expect(next.buildings[collapse.building_id]).toBeUndefined()
    expect(next.order).not.toContain(collapse.building_id)
    expect(next.tombstones.map((t) => t.id)).toContain(collapse.tombstone.id)
  })

  it('with no city yet, is just the snapshot', () => {
    expect(resyncFromSnapshot(null, snapshot)).toEqual(cityFromSnapshot(snapshot))
  })
})
