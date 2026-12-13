import { StreamEvent } from './city-types'

// WSS /v1/city/stream client: reconnects with backoff (1 s, 2 s, 4 s … 30 s) and reports
// whether the stream is up, so the app can re-read the snapshot less often while it is.

const EVENT_TYPES = new Set(['trades', 'rise', 'crack', 'collapse', 'graduate', 'price'])
const MAX_BACKOFF_MS = 30_000

export function streamUrl(apiUrl: string) {
  return `${apiUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/v1/city/stream`
}

// Only well-formed events reach the city: anything else from the socket is dropped.
export function parseStreamMessage(raw: unknown): StreamEvent | 'hello' | null {
  if (typeof raw !== 'string') return null
  let m: unknown
  try {
    m = JSON.parse(raw)
  } catch {
    return null
  }
  if (!m || typeof m !== 'object') return null
  const type = (m as { type?: unknown }).type
  if (type === 'hello') return 'hello'
  if (typeof type !== 'string' || !EVENT_TYPES.has(type)) return null
  if (typeof (m as { ts?: unknown }).ts !== 'string') return null
  if (type === 'rise') {
    const b = (m as { building?: { id?: unknown } }).building
    return b && typeof b.id === 'string' ? (m as StreamEvent) : null
  }
  return typeof (m as { building_id?: unknown }).building_id === 'string' ? (m as StreamEvent) : null
}

export function backoffMs(attempt: number) {
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.max(0, attempt))
}

type SocketLike = {
  onopen: (() => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  close: () => void
}

export function connectCityStream(opts: {
  url: string
  onEvent: (e: StreamEvent) => void
  // Called on every (re)connect: the app re-reads the snapshot to cover anything missed.
  onHello: (reconnect: boolean) => void
  onStatus: (up: boolean) => void
  makeSocket?: (url: string) => SocketLike
  setTimer?: (f: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}) {
  const make = opts.makeSocket ?? ((u: string) => new WebSocket(u) as unknown as SocketLike)
  const setTimer = opts.setTimer ?? ((f, ms) => setTimeout(f, ms))
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let attempt = 0
  let connectedOnce = false
  let stopped = false
  let socket: SocketLike | null = null
  let timer: unknown = null

  const open = () => {
    if (stopped) return
    const ws = make(opts.url)
    socket = ws
    ws.onmessage = (e) => {
      const parsed = parseStreamMessage(e.data)
      if (parsed === 'hello') {
        attempt = 0
        opts.onStatus(true)
        opts.onHello(connectedOnce)
        connectedOnce = true
      } else if (parsed) {
        opts.onEvent(parsed)
      }
    }
    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      opts.onStatus(false)
      if (stopped) return
      timer = setTimer(open, backoffMs(attempt++))
    }
    ws.onerror = () => {} // onclose follows and schedules the retry
  }
  open()

  return () => {
    stopped = true
    if (timer != null) clearTimer(timer)
    const ws = socket
    socket = null
    ws?.close()
  }
}
