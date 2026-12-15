// WSS /v1/city/stream: pushes city changes so phones don't re-download the snapshot.
//   crack, graduate     straight from the detector
//   collapse            from the city, with the tombstone named
//   rise, trades, price from comparing consecutive snapshots (see diffSnapshots)
// The stream is a hint layer: the app still re-reads the snapshot now and then to resync.
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import type { Building, Tombstone } from "./city.js";
import type { Detection } from "../detector.js";
import { isPlausiblePool } from "./sanity.js";

export type StreamEvent =
  | { type: "trades"; building_id: string; count: number; ts: string }
  | { type: "rise"; building: Building; ts: string }
  | { type: "crack"; building_id: string; liquidity_change_pct: number; window_min: number; tx: string; remover: string; ts: string }
  | { type: "collapse"; building_id: string; tombstone: Tombstone; ts: string }
  | { type: "graduate"; building_id: string; from_pool: string; to_pool: string; source: "pointer" | "inferred"; ts: string }
  | { type: "price"; building_id: string; mcap_usd: number; change_24h_pct: number | null; ts: string };

const MAX_TRADES_PER_EVENT = 20;

/**
 * Events between two snapshots.
 * - rise: a building that was not there before (not on the first snapshot).
 * - trades: CoinGecko gives a 5-minute trade count, not single trades. When a building's data
 *   refreshes we send the share of that rate for the time since its last refresh. It lights
 *   windows at the real pace; it is not a list of trades.
 * - price: market cap or 24h change moved.
 * Status changes are not diffed: cracks and collapses come from the detector, once each.
 */
export function diffSnapshots(prev: Map<string, Building> | null, next: Building[], nowMs: number): StreamEvent[] {
  if (!prev) return [];
  const ts = new Date(nowMs).toISOString();
  const out: StreamEvent[] = [];
  for (const b of next) {
    const old = prev.get(b.id);
    if (!old) {
      // The stream never announces what the snapshot hides (same rule, same numbers).
      if (!isPlausiblePool(b)) continue;
      out.push({ type: "rise", building: b, ts });
      continue;
    }
    if (b.updated_at !== old.updated_at && b.trades_5m > 0 && b.status !== "collapsed") {
      const dt = Math.max(0, Date.parse(b.updated_at) - Date.parse(old.updated_at));
      const count = Math.min(MAX_TRADES_PER_EVENT, Math.max(1, Math.round((b.trades_5m * dt) / 300_000)));
      out.push({ type: "trades", building_id: b.id, count, ts });
    }
    if (b.mcap_usd !== old.mcap_usd || b.change_24h_pct !== old.change_24h_pct) {
      out.push({ type: "price", building_id: b.id, mcap_usd: b.mcap_usd, change_24h_pct: b.change_24h_pct, ts });
    }
  }
  return out;
}

export type StreamHubOptions = {
  now?: () => number;
  maxClients?: number;
  pingMs?: number;
  log?: (m: string) => void;
};

export function createStreamHub(opts: StreamHubOptions = {}) {
  const now = opts.now ?? Date.now;
  const maxClients = opts.maxClients ?? 1000;
  const log = opts.log ?? (() => {});
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let prev: Map<string, Building> | null = null;
  let source: "live" | "mock" = "live";
  const counts = { sent: 0, connections: 0, refused: 0 };

  wss.on("connection", (ws: WebSocket) => {
    counts.connections++;
    ws.send(JSON.stringify({ type: "hello", source, ts: new Date(now()).toISOString() }));
    ws.on("message", () => {}); // the stream is one-way; anything sent is ignored
    ws.on("error", () => {});
  });

  // Keep connections alive through proxies and drop dead ones.
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on("connection", (ws) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
  });
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, opts.pingMs ?? 25_000);
  pinger.unref?.();

  function broadcast(e: StreamEvent) {
    const msg = JSON.stringify(e);
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
        counts.sent++;
      }
    }
  }

  return {
    /** Accept upgrades on `path` of this HTTP server. */
    attach(server: Server, path = "/v1/city/stream") {
      server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        const url = new URL(req.url ?? "/", "http://x");
        if (url.pathname !== path) {
          // Nothing else on this server takes WebSocket upgrades: answer instead of hanging.
          socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
          socket.destroy();
          return;
        }
        if (wss.clients.size >= maxClients) {
          counts.refused++;
          socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      });
    },
    /** Call with each new snapshot: sends rise, trades and price events. */
    onSnapshot(snap: { buildings: Building[]; source?: "live" | "mock" }) {
      source = snap.source ?? "live";
      if (source === "mock") return; // mocks never stream as if they were live
      const events = diffSnapshots(prev, snap.buildings, now());
      prev = new Map(snap.buildings.map((b) => [b.id, b]));
      for (const e of events) broadcast(e);
      if (events.length) log(`streamed ${events.length} snapshot events`);
    },
    /** Call with each detection. A collapse is sent only with its named tombstone. */
    onDetection(d: Detection, tombstone?: Tombstone) {
      if (d.type === "collapse") {
        if (tombstone) broadcast({ type: "collapse", building_id: d.building_id, tombstone, ts: d.ts });
        return;
      }
      broadcast(d);
    },
    broadcast,
    stats: () => ({ clients: wss.clients.size, ...counts }),
    close() {
      clearInterval(pinger);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

export type StreamHub = ReturnType<typeof createStreamHub>;
