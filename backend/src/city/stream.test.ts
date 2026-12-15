// City stream tests: the snapshot diff rules, and a real WebSocket round trip on a local port.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import type { Building, Tombstone } from "./city.js";
import type { Detection } from "../detector.js";
import type { RawPool } from "../adapter.js";
import { createCity } from "./city.js";
import { createStreamHub, diffSnapshots } from "./stream.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const T0 = Date.parse("2026-12-13T12:00:00Z");
function b(id: string, over: Partial<Building> = {}): Building {
  return {
    id,
    current_pool: id.replace("solana:", ""),
    token_mint: "M" + id,
    symbol: "SYM",
    name: "Sym",
    district: "downtown",
    mcap_usd: 1_000_000,
    liquidity_usd: 100_000,
    change_24h_pct: 5,
    trades_5m: 60,
    pool_created_at: null,
    status: "alive",
    live: true,
    updated_at: new Date(T0).toISOString(),
    stage: "dex",
    bonding_pct: null,
    migrated_to: null,
    price_usd: 1,
    is_stock: false,
    issuer: null,
    flags: { is_nsfw: false },
    ...over,
  };
}
const map = (bs: Building[]) => new Map(bs.map((x) => [x.id, x]));

await test("first snapshot sends nothing (no fake rises on start)", () => {
  assert.deepEqual(diffSnapshots(null, [b("solana:A")], T0), []);
});

await test("a new building rises; an unchanged one sends nothing", () => {
  const ev = diffSnapshots(map([b("solana:A")]), [b("solana:A"), b("solana:B")], T0);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, "rise");
  assert.equal(ev[0].type === "rise" && ev[0].building.id, "solana:B");
});

await test("trades: the 5-min rate's share of the time since the last refresh, capped", () => {
  const later = new Date(T0 + 120_000).toISOString(); // 2 min later
  const ev = diffSnapshots(map([b("solana:A")]), [b("solana:A", { updated_at: later })], T0 + 120_000);
  assert.deepEqual(ev, [{ type: "trades", building_id: "solana:A", count: 20, ts: later }]); // 60*2/5 = 24, capped at 20
  const slow = diffSnapshots(map([b("solana:A", { trades_5m: 5 })]), [b("solana:A", { trades_5m: 5, updated_at: later })], T0 + 120_000);
  assert.equal(slow[0].type === "trades" && slow[0].count, 2);
  // No refresh, no trades; a quiet pool sends none.
  assert.deepEqual(diffSnapshots(map([b("solana:A", { trades_5m: 0 })]), [b("solana:A", { trades_5m: 0, updated_at: later })], T0), []);
});

await test("price: sent when market cap or 24h change moves, with null change kept null", () => {
  const ev = diffSnapshots(map([b("solana:A")]), [b("solana:A", { mcap_usd: 1_100_000, change_24h_pct: null })], T0);
  assert.deepEqual(ev, [{ type: "price", building_id: "solana:A", mcap_usd: 1_100_000, change_24h_pct: null, ts: new Date(T0).toISOString() }]);
});

await test("a status change alone is not diffed (cracks come from the detector, once)", () => {
  assert.deepEqual(diffSnapshots(map([b("solana:A")]), [b("solana:A", { status: "cracking" })], T0), []);
});

async function withHub(fn: (url: string, hub: ReturnType<typeof createStreamHub>) => Promise<void>, maxClients = 10) {
  const server = createServer((_, res) => res.end("http"));
  const hub = createStreamHub({ now: () => T0, maxClients, pingMs: 60_000 });
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`ws://127.0.0.1:${port}`, hub);
  } finally {
    hub.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
}
function connect(url: string) {
  const ws = new WebSocket(url);
  const got: unknown[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (m) => {
    got.push(JSON.parse(String(m)));
    waiters.splice(0).forEach((w) => w());
  });
  const until = async (n: number) => {
    while (got.length < n) await new Promise<void>((r, j) => (waiters.push(r), setTimeout(() => j(new Error(`timeout at ${got.length}/${n}`)), 2000)));
  };
  return { ws, got, until, open: new Promise<void>((r, j) => (ws.once("open", () => r()), ws.once("error", j))) };
}

await test("websocket: hello on connect, then detections and snapshot diffs in order", async () => {
  await withHub(async (url, hub) => {
    const c = connect(`${url}/v1/city/stream`);
    await c.open;
    await c.until(1);
    assert.deepEqual(c.got[0], { type: "hello", source: "live", ts: new Date(T0).toISOString() });
    const crack: Detection = { type: "crack", building_id: "solana:A", liquidity_change_pct: -62, window_min: 4, tx: "TX", remover: "R", ts: "2026-12-13T12:00:00.000Z" };
    hub.onDetection(crack);
    hub.onSnapshot({ buildings: [b("solana:A")] }); // first: nothing
    hub.onSnapshot({ buildings: [b("solana:A"), b("solana:B")] }); // rise B
    await c.until(3);
    assert.deepEqual(c.got[1], crack);
    assert.equal((c.got[2] as { type: string }).type, "rise");
    assert.equal(hub.stats().clients, 1);
    c.ws.close();
  });
});

await test("websocket: a collapse goes out only with its named tombstone; mock snapshots never stream", async () => {
  await withHub(async (url, hub) => {
    const c = connect(`${url}/v1/city/stream`);
    await c.open;
    await c.until(1);
    const d: Detection = {
      type: "collapse",
      building_id: "solana:A",
      tombstone: { id: "solana:A", lived_seconds: 10, peak_liquidity_usd: 1, collapsed_at: "x", tx: "TX", remover: "R" },
      ts: "2026-12-13T12:00:00Z",
    };
    hub.onDetection(d); // no tombstone (already buried): nothing
    const named: Tombstone = { ...d.tombstone, symbol: "KITE" };
    hub.onDetection(d, named);
    hub.onSnapshot({ buildings: [b("solana:A")], source: "mock" });
    hub.onSnapshot({ buildings: [b("solana:A"), b("solana:B")], source: "mock" });
    await c.until(2);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(c.got.length, 2);
    assert.deepEqual(c.got[1], { type: "collapse", building_id: "solana:A", tombstone: named, ts: d.ts });
    c.ws.close();
  });
});

await test("sanity: a fake building does not rise, a normal one does", () => {
  const fake = b("solana:BTC", { liquidity_usd: 39e12, mcap_usd: 1.7e18, trades_5m: 0 });
  const ok = b("solana:OK", { liquidity_usd: 250_000, mcap_usd: 2_000_000, trades_5m: 12 });
  const ev = diffSnapshots(map([b("solana:A")]), [b("solana:A"), fake, ok], T0 + 60_000).filter((e) => e.type === "rise");
  assert.deepEqual(ev.map((e) => (e.type === "rise" ? e.building.id : "")), ["solana:OK"]);
});

await test("sanity: stream and snapshot agree on which buildings exist (city snapshots fed to the diff)", async () => {
  const mk = (addr: string, a: Record<string, unknown> = {}): RawPool => ({
    id: `solana_${addr}`,
    attributes: { address: addr, name: "B / SOL", reserve_in_usd: "100000", fdv_usd: "1000000", base_token_price_usd: "1", transactions: { m5: { buys: 5, sells: 5 } }, ...a },
    relationships: { base_token: { data: { id: `solana_M${addr}` } }, quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112" } } },
  });
  let now = T0;
  const city = createCity({ cg: async <T>() => ({ data: [] }) as T, now: () => now, callsThisHour: () => 0 });
  city.onPool(mk("First"));
  const before = city.snapshot().buildings;
  now += 60_000;
  city.onPool(mk("Fake", { reserve_in_usd: "39000000000000", fdv_usd: "1700000000000000000", transactions: { m5: { buys: 0, sells: 0 } } }));
  city.onPool(mk("Real", { reserve_in_usd: "250000", transactions: { m5: { buys: 8, sells: 4 } } }));
  const after = city.snapshot().buildings;
  const risen = diffSnapshots(map(before), after, now).filter((e) => e.type === "rise").map((e) => (e.type === "rise" ? e.building.current_pool : ""));
  assert.deepEqual(risen, ["Real"]);
  assert.equal(after.some((x) => x.current_pool === "Fake"), false);
});

await test("websocket: other paths get 404; over the client limit is refused", async () => {
  await withHub(async (url) => {
    const wrong = connect(`${url}/elsewhere`);
    await assert.rejects(wrong.open, /404/);
    const a = connect(`${url}/v1/city/stream`);
    await a.open;
    const over = connect(`${url}/v1/city/stream`);
    await assert.rejects(over.open, /503/);
    a.ws.close();
  }, 1);
});

console.log(`\n${passed} stream tests passed`);
