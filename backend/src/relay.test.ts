// Run with: npm test. Fake CoinGecko, fake clock, fake numbers. Nothing here reaches the app.
import assert from "node:assert/strict";
import { createRelayCore, type Deps } from "./relay-core.js";
import type { RawPool } from "./adapter.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const SOL = "solana_So11111111111111111111111111111111111111112";
const T0 = Date.parse("2026-12-10T10:00:00Z");
const min = (n: number) => n * 60_000;

function pool(addr: string, mint: string, reserve: number, extra: Record<string, unknown> = {}): RawPool {
  return {
    id: `solana_${addr}`,
    attributes: { address: addr, reserve_in_usd: String(reserve), pool_created_at: "2026-12-10T09:00:00Z", ...extra },
    relationships: { base_token: { data: { id: `solana_${mint}` } }, quote_token: { data: { id: SOL } } },
  };
}

type Harness = ReturnType<typeof makeHarness>;
function makeHarness(opts: { callsThisHour?: () => number; maxPools?: number } = {}) {
  const state = { t: T0, pools: new Map<string, RawPool>(), events: new Map<string, unknown[]>(), eventsFail: new Set<string>(), paths: [] as string[] };
  const recorded: { kind: string; payload: unknown }[] = [];
  const cg = (async (path: string) => {
    state.paths.push(path);
    if (path.includes("/pools/multi/")) {
      const ids = path.split("/pools/multi/")[1].split(",");
      return { data: ids.map((id) => state.pools.get(id)).filter(Boolean) };
    }
    if (path.includes("/liquidity_events")) {
      const id = path.split("/pools/")[1].split("/")[0];
      if (state.eventsFail.has(id)) throw new Error(`CoinGecko 400 for ${path}`);
      return { data: state.events.get(id) ?? [] };
    }
    return { data: [] };
  }) as Deps["cg"];
  const deps: Deps = {
    cg,
    record: (kind, payload) => void recorded.push({ kind, payload }),
    now: () => state.t,
    log: () => {},
    callsThisHour: opts.callsThisHour ?? (() => 0),
  };
  const core = createRelayCore(deps, { maxPools: opts.maxPools ?? 150 });
  return { state, recorded, core };
}
const removeEvent = (txId: string, t: number, usd: number) => ({
  id: txId,
  attributes: { tx_hash: txId, tx_from_address: "FAKE_REMOVER", block_timestamp: new Date(t).toISOString(), kind: "remove", volume_in_usd: String(usd) },
});
const detections = (h: Harness) => h.recorded.filter((r) => r.kind === "detection").map((r) => r.payload as { type: string });

await test("62% drop plus a remove event -> crack is recorded", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M1", symbol: "M1", pool: "P1", fromPool: null, ts: T0 });
  h.state.pools.set("P1", pool("P1", "M1", 100_000));
  await h.core.tick();
  h.state.t = T0 + min(4);
  h.state.pools.set("P1", pool("P1", "M1", 38_000));
  h.state.events.set("P1", [removeEvent("TX1", h.state.t - 30_000, 62_000)]);
  await h.core.tick();
  const d = detections(h);
  assert.equal(d.length, 1);
  assert.equal(d[0].type, "crack");
  assert.equal(h.core.stats().counts.crack, 1);
});

await test("small drop does not trigger a liquidity-events call (saves credits)", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M1", symbol: null, pool: "P1", fromPool: null, ts: T0 });
  h.state.pools.set("P1", pool("P1", "M1", 100_000));
  await h.core.tick();
  h.state.t = T0 + min(2);
  h.state.pools.set("P1", pool("P1", "M1", 90_000));
  await h.core.tick();
  assert.equal(h.state.paths.filter((p) => p.includes("liquidity_events")).length, 0);
});

await test("DEX without liquidity events (400) -> asked once, never again, no crack", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M1", symbol: null, pool: "P1", fromPool: null, ts: T0 });
  h.state.eventsFail.add("P1");
  h.state.pools.set("P1", pool("P1", "M1", 100_000));
  await h.core.tick();
  for (const m of [4, 6, 8]) {
    h.state.t = T0 + min(m);
    h.state.pools.set("P1", pool("P1", "M1", 100_000 - m * 9_000));
    await h.core.tick();
  }
  assert.equal(h.state.paths.filter((p) => p.includes("liquidity_events")).length, 1);
  assert.equal(h.core.stats().poolsWithoutRemoveEvents, 1);
  assert.equal(detections(h).filter((x) => x.type === "crack").length, 0);
});

await test("launchpad token graduates via pointer -> graduate, old pool retired, new pool polled", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "launchpad_new", token: "M2", symbol: null, pool: "A", fromPool: null, ts: T0 });
  h.state.pools.set("A", pool("A", "M2", 90_000, { launchpad_details: { completed: false, migrated_destination_pool_address: null } }));
  await h.core.tick();
  assert.equal(h.core.detector.status("A"), "scaffolding");

  await h.core.onNewToken({ type: "launchpad_graduated", token: "M2", symbol: null, pool: "B", fromPool: "A", ts: T0 + min(5) });
  h.state.t = T0 + min(5);
  h.state.pools.set("A", pool("A", "M2", 0, { launchpad_details: { completed: true, migrated_destination_pool_address: "B" } }));
  h.state.pools.set("B", pool("B", "M2", 60_000));
  await h.core.tick();

  const d = detections(h);
  assert.equal(d.filter((x) => x.type === "graduate").length, 1);
  assert.equal(d.filter((x) => x.type === "collapse").length, 0);
  assert.equal(h.core.detector.status("B"), "alive");

  h.state.paths.length = 0;
  h.state.t = T0 + min(6);
  await h.core.tick();
  const poll = h.state.paths.find((p) => p.includes("/pools/multi/")) ?? "";
  assert.ok(poll.includes("B") && !poll.includes("multi/A"), `expected only B to be polled, got ${poll}`);
});

await test("destination unknown at graduation -> still graduates when the pointer appears", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "launchpad_new", token: "M3", symbol: null, pool: "A", fromPool: null, ts: T0 });
  h.state.pools.set("A", pool("A", "M3", 50_000, { launchpad_details: { completed: false } }));
  await h.core.tick();
  await h.core.onNewToken({ type: "launchpad_graduated", token: "M3", symbol: null, pool: null, fromPool: "A", ts: T0 });
  h.state.t = T0 + min(1);
  h.state.pools.set("A", pool("A", "M3", 0, { launchpad_details: { completed: true, migrated_destination_pool_address: null } }));
  await h.core.tick();
  assert.equal(detections(h).filter((x) => x.type === "collapse").length, 0);
  h.state.t = T0 + min(2);
  h.state.pools.set("A", pool("A", "M3", 0, { launchpad_details: { completed: true, migrated_destination_pool_address: "B" } }));
  await h.core.tick();
  assert.equal(detections(h).filter((x) => x.type === "graduate").length, 1);
});

await test("collapsed pool stops being polled", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M4", symbol: null, pool: "P4", fromPool: null, ts: T0 });
  h.state.pools.set("P4", pool("P4", "M4", 50_000));
  await h.core.tick();
  h.state.t = T0 + min(3);
  h.state.pools.set("P4", pool("P4", "M4", 400));
  h.state.events.set("P4", [removeEvent("TXC", h.state.t - 10_000, 49_600)]);
  await h.core.tick();
  assert.ok(detections(h).some((x) => x.type === "collapse"));
  h.state.paths.length = 0;
  await h.core.tick();
  assert.equal(h.state.paths.filter((p) => p.includes("/pools/multi/")).length, 0);
});

await test("a collapse by the reserve floor still carries its remove transaction", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M9", symbol: null, pool: "P9", fromPool: null, ts: T0 });
  h.state.pools.set("P9", pool("P9", "M9", 30_000));
  await h.core.tick();
  h.state.t = T0 + min(2);
  h.state.pools.set("P9", pool("P9", "M9", 300)); // under the floor in one poll: no remove seen yet
  h.state.events.set("P9", [removeEvent("TXOLD", h.state.t - 90_000, 100), removeEvent("TXPULL", h.state.t - 20_000, 29_700)]);
  await h.core.tick();
  const c = h.recorded.find((r) => r.kind === "detection" && (r.payload as { type: string }).type === "collapse");
  assert.ok(c, "collapse recorded");
  const t = (c!.payload as { tombstone: { tx: string | null; remover: string | null } }).tombstone;
  assert.equal(t.tx, "TXPULL");
  assert.equal(t.remover, "FAKE_REMOVER");
});

await test("hourly call budget stops polling", async () => {
  const h = makeHarness({ callsThisHour: () => 5000 });
  await h.core.onNewToken({ type: "dex_new", token: "M5", symbol: null, pool: "P5", fromPool: null, ts: T0 });
  await h.core.tick();
  assert.equal(h.state.paths.length, 0);
});

await test("watchlist is capped", async () => {
  const h = makeHarness({ maxPools: 2 });
  assert.equal(h.core.addPool("X1", "t"), true);
  assert.equal(h.core.addPool("X2", "t"), true);
  assert.equal(h.core.addPool("X3", "t"), false);
});

await test("samples and births are recorded for the survival data", async () => {
  const h = makeHarness();
  await h.core.onNewToken({ type: "dex_new", token: "M6", symbol: null, pool: "P6", fromPool: null, ts: T0 });
  h.state.pools.set("P6", pool("P6", "M6", 12_000));
  await h.core.tick();
  const kinds = h.recorded.map((r) => r.kind);
  assert.ok(kinds.includes("new_token") && kinds.includes("sample"));
});

console.log(`\n${passed} relay tests passed`);
