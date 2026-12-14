// Stream load test: N clients connect to /v1/city/stream, hold for a while, report.
// Usage: npx tsx src/load-test.ts [wss://host/v1/city/stream] [clients=20] [seconds=30]
import WebSocket from "ws";

const url = process.argv[2] ?? "wss://long-tail-city-api.fly.dev/v1/city/stream";
const n = Number(process.argv[3] ?? 20);
const secs = Number(process.argv[4] ?? 30);

type R = { hello: number | null; messages: number; closed: string | null; error: string | null };
const results: R[] = [];
const t0 = Date.now();
await Promise.all(
  Array.from({ length: n }, (_, i) =>
    new Promise<void>((resolve) => {
      const r: R = { hello: null, messages: 0, closed: null, error: null };
      results[i] = r;
      const start = Date.now();
      const ws = new WebSocket(url);
      ws.on("message", (m) => {
        r.messages++;
        if (r.hello == null && String(m).includes('"hello"')) r.hello = Date.now() - start;
      });
      ws.on("error", (e) => (r.error = e.message));
      ws.on("close", (code) => {
        r.closed ??= `closed ${code} after ${Math.round((Date.now() - start) / 1000)}s`;
        resolve();
      });
      setTimeout(() => {
        r.closed ??= "held";
        ws.close();
      }, secs * 1000);
    }),
  ),
);
const hellos = results.map((r) => r.hello).filter((h): h is number => h != null).sort((a, b) => a - b);
const pct = (p: number) => hellos[Math.min(hellos.length - 1, Math.floor((p / 100) * hellos.length))];
console.log(JSON.stringify({
  url, clients: n, seconds: secs,
  connected: hellos.length,
  held_full_time: results.filter((r) => r.closed === "held").length,
  hello_ms: hellos.length ? { p50: pct(50), p95: pct(95), max: hellos.at(-1) } : null,
  messages_total: results.reduce((s, r) => s + r.messages, 0),
  errors: [...new Set(results.map((r) => r.error).filter(Boolean))],
  wall_s: Math.round((Date.now() - t0) / 1000),
}, null, 2));
