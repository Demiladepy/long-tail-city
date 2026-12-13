// Wires the relay core to the real world: CoinGecko WebSocket, REST polling, files.
// Starts only when RELAY_ENABLED=true in .env, so nobody burns credits by accident.
import WebSocket from "ws";
import { cg, creditStats } from "./coingecko.js";
import { record } from "./recorder.js";
import { parseNewTokenMessage, type RawPool } from "./adapter.js";
import { createRelayCore } from "./relay-core.js";

const log = (m: string) => console.log(`[relay] ${m}`);

let onDetection: ((d: unknown) => void) | undefined;
let onPool: ((p: RawPool, source: string) => void) | undefined;
const recordAndNotify = async (kind: string, payload: unknown) => {
  await record(kind, payload);
  if (kind === "detection") onDetection?.(payload);
};

const core = createRelayCore(
  { cg, record: recordAndNotify, onPool: (p, source) => onPool?.(p, source), now: () => Date.now(), log, callsThisHour: () => creditStats().callsThisHour },
  {
    maxPools: Number(process.env.MAX_POOLS ?? 150),
    hourlyCallBudget: Number(process.env.HOURLY_CALL_BUDGET ?? 1500),
  },
);

const ws = { connected: false, lastMessageAt: null as string | null, reconnects: 0 };
export const relayStats = () => ({ ...core.stats(), websocket: ws });

const CHANNEL = JSON.stringify({ channel: "OnchainNewToken" });
const FILTER = JSON.stringify({
  network_ids: ["solana"],
  event_types: ["launchpad_new", "launchpad_graduated", "dex_new"],
  action: "set_filter",
});

let rawLogged = 0;

function connect() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) return log("no API key, WebSocket not started");
  const sock = new WebSocket("wss://stream.coingecko.com/v1", { headers: { "x-cg-pro-api-key": key } });

  sock.on("open", () => {
    ws.connected = true;
    log("websocket open, subscribing to OnchainNewToken");
    sock.send(JSON.stringify({ command: "subscribe", identifier: CHANNEL }));
  });

  sock.on("message", (data: WebSocket.RawData) => {
    const raw = data.toString();
    ws.lastMessageAt = new Date().toISOString();
    // Log the first few raw messages so we can check the real format against the docs.
    if (rawLogged < 15) {
      rawLogged++;
      log(`raw message ${rawLogged}: ${raw.slice(0, 300)}`);
    }
    try {
      const m = JSON.parse(raw);
      if (m?.type === "confirm_subscription") {
        sock.send(JSON.stringify({ command: "message", identifier: CHANNEL, data: FILTER }));
        return;
      }
    } catch {
      return;
    }
    const ev = parseNewTokenMessage(raw);
    if (ev) core.onNewToken(ev).catch((e) => log(`new token handling failed: ${e}`));
  });

  sock.on("close", () => {
    ws.connected = false;
    ws.reconnects++;
    log("websocket closed, reconnecting in 5s");
    setTimeout(connect, 5000);
  });
  sock.on("error", (e: Error) => log(`websocket error: ${e.message}`));
}

/** The relay's detector: the live city reads building status and stable ids from it. */
export const relayDetector = core.detector;

export async function startRelay(
  opts: { onDetection?: (d: unknown) => void; onPool?: (p: RawPool, source: string) => void } = {},
) {
  onDetection = opts.onDetection;
  onPool = opts.onPool;
  const pollMs = Number(process.env.POLL_MS ?? 30_000);
  log(`starting (poll every ${pollMs / 1000}s, max ${process.env.MAX_POOLS ?? 150} pools)`);
  connect();
  await core.seedNewPools(2);
  setInterval(() => void core.tick().catch((e) => log(`tick failed: ${e}`)), pollMs);
  setInterval(() => void core.seedNewPools(1).catch((e) => log(`seed failed: ${e}`)), 300_000);
}
