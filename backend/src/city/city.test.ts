// Live city snapshot tests. Fixtures follow CoinGecko's documented megafilter / multi-pool shapes. No network.
import assert from "node:assert/strict";
import type { RawPool } from "../adapter.js";
import type { Detection } from "../detector.js";
import { createCity, type Tombstone } from "./city.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function pool(addr: string, base: string, quote: string, a: Record<string, unknown> = {}): RawPool {
  return {
    id: `solana_${addr}`,
    attributes: {
      address: addr,
      name: `${a.baseSym ?? "BASE"} / ${a.quoteSym ?? "SOL"}`,
      reserve_in_usd: "100000",
      fdv_usd: "5000000",
      market_cap_usd: null,
      base_token_price_usd: "0.5",
      quote_token_price_usd: "180",
      price_change_percentage: { h24: "-12.4" },
      transactions: { m5: { buys: 30, sells: 7 } },
      pool_created_at: "2026-12-01T00:00:00Z",
      ...a,
    },
    relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } },
  };
}
const inc = (mint: string, symbol: string, name = symbol) => ({ id: `solana_${mint}`, type: "token", attributes: { address: mint, symbol, name } });

function setup(routes: { megafilter?: (url: string) => { data: RawPool[]; included?: unknown[] }; multi?: (url: string) => { data: RawPool[] }; price?: (url: string) => unknown } = {}) {
  const calls: string[] = [];
  let t = Date.parse("2026-12-13T12:00:00Z");
  let callsThisHour = 0;
  const statuses = new Map<string, "scaffolding" | "alive" | "cracking" | "collapsed">();
  const ids = new Map<string, string>();
  const saved: Tombstone[][] = [];
  const city = createCity(
    {
      cg: async <T>(url: string) => {
        calls.push(url);
        callsThisHour++;
        if (url.includes("megafilter")) return (routes.megafilter?.(url) ?? { data: [] }) as T;
        if (url.includes("/pools/multi/")) return (routes.multi?.(url) ?? { data: [] }) as T;
        if (url.includes("token_price")) return (routes.price?.(url) ?? {}) as T;
        throw new Error("unexpected " + url);
      },
      now: () => t,
      callsThisHour: () => callsThisHour,
      status: (p) => statuses.get(p) ?? null,
      buildingId: (p) => ids.get(p) ?? null,
      saveTombstones: async (x) => void saved.push(x),
    },
    { hourlyCallBudget: 100 },
  );
  return { city, calls, statuses, ids, saved, advance: (ms: number) => (t += ms), setCalls: (n: number) => (callsThisHour = n) };
}

await test("downtown: megafilter for Solana by 24h volume, with token names; one building per pool", async () => {
  const { city, calls } = setup({
    megafilter: (u) =>
      u.includes("h24_volume_usd_desc") && !u.includes("rwa_stock")
        ? { data: [pool("PoolBonk", "BonkMint", SOL, { reserve_in_usd: "2500000" })], included: [inc("BonkMint", "BONK", "Bonk")] }
        : { data: [] },
  });
  await city.refreshDowntown();
  const u = new URL("https://x" + calls[0]);
  assert.equal(u.pathname, "/onchain/pools/megafilter");
  assert.equal(u.searchParams.get("networks"), "solana");
  assert.equal(u.searchParams.get("sort"), "h24_volume_usd_desc");
  assert.equal(u.searchParams.get("reserve_in_usd_min"), "50000");
  assert.equal(u.searchParams.get("reserve_in_usd_max"), "100000000", "fake mega-pools are excluded by the query, not only hidden afterwards");
  assert.equal(u.searchParams.get("include"), "base_token,quote_token");
  const b = city.snapshot().buildings[0];
  assert.equal(b.id, "solana:PoolBonk");
  assert.equal(b.current_pool, "PoolBonk");
  assert.equal(b.token_mint, "BonkMint");
  assert.equal(b.symbol, "BONK");
  assert.equal(b.name, "Bonk");
  assert.equal(b.district, "downtown");
  assert.equal(b.liquidity_usd, 2_500_000);
  assert.equal(b.mcap_usd, 5_000_000); // FDV when market cap is null
  assert.equal(b.change_24h_pct, -12.4);
  assert.equal(b.trades_5m, 37);
  assert.equal(b.status, "alive");
  assert.equal(b.stage, "dex");
  assert.equal(b.live, true);
  assert.equal(city.snapshot().attribution, "Powered by CoinGecko API");
  assert.equal(city.snapshot().source, "live");
});

await test("downtown: pages until a short page, never past the configured pages", async () => {
  const full = Array.from({ length: 20 }, (_, i) => pool(`P${i}`, `M${i}`, SOL));
  let page = 0;
  const { city, calls } = setup({ megafilter: () => (++page === 1 ? { data: full } : { data: full.slice(0, 3) }) });
  await city.refreshDowntown();
  assert.equal(calls.length, 2);
  assert.equal(city.snapshot().buildings.length, 20); // P0..P19 (page 2 repeats the first three)
});

await test("stock district: rwa_stock preset, the stock is the token, change and price are the stock's own", async () => {
  const { city, calls } = setup({
    megafilter: (u) =>
      u.includes("rwa_stock")
        ? { data: [pool("PoolTsla", USDC, "TslaxMint", { baseSym: "USDC", quoteSym: "TSLAx", price_change_percentage: { h24: "0.01" } })], included: [inc("TslaxMint", "TSLAx", "Tesla xStock")] }
        : { data: [] },
    price: () => ({ data: { attributes: { token_prices: { TslaxMint: "412.5" }, h24_price_change_percentage: { TslaxMint: "3.2" }, market_cap_usd: { TslaxMint: "9000000" } } } }),
  });
  await city.refreshStocks();
  assert.ok(calls[0].includes("quote_token_preset=rwa_stock"));
  assert.ok(calls[1].startsWith("/onchain/simple/networks/solana/token_price/TslaxMint?include_24hr_price_change=true"));
  const b = city.snapshot().buildings[0];
  assert.equal(b.district, "stocks");
  assert.equal(b.is_stock, true);
  assert.equal(b.token_mint, "TslaxMint");
  assert.equal(b.symbol, "TSLAx");
  assert.equal(b.change_24h_pct, 3.2); // not the USDC side's 0.01
  assert.equal(b.price_usd, 412.5);
  assert.equal(b.mcap_usd, 9_000_000);
});

await test("new town: relay pools; a bonding-curve pool is scaffolding with its graduation %", async () => {
  const { city } = setup();
  city.onPool(pool("CurvePool", "PumpMint", SOL, { baseSym: "PUMP", launchpad_details: { graduation_percentage: 64, completed: false } }));
  const b = city.snapshot().buildings[0];
  assert.equal(b.district, "outskirts");
  assert.equal(b.status, "scaffolding");
  assert.equal(b.stage, "bonding");
  assert.equal(b.bonding_pct, 64);
  assert.equal(b.symbol, "PUMP"); // from the pool name when no token names are included
});

await test("a token on the quote side gets no invented 24h change or market cap", async () => {
  const { city } = setup();
  city.onPool(pool("QuoteSide", SOL, "OddMint", { baseSym: "SOL", quoteSym: "ODD" }));
  const b = city.snapshot().buildings[0];
  assert.equal(b.token_mint, "OddMint");
  assert.equal(b.symbol, "ODD");
  assert.equal(b.change_24h_pct, null);
  assert.equal(b.mcap_usd, 0);
});

await test("status and stable id come from the detector (graduated pools keep their building)", async () => {
  const { city, statuses, ids } = setup();
  ids.set("NewDexPool", "solana:OldCurvePool");
  statuses.set("NewDexPool", "cracking");
  city.onPool(pool("NewDexPool", "GradMint", SOL, { launchpad_details: { completed: true, migrated_destination_pool_address: "NewDexPool" } }));
  const b = city.snapshot().buildings[0];
  assert.equal(b.id, "solana:OldCurvePool");
  assert.equal(b.current_pool, "NewDexPool");
  assert.equal(b.status, "cracking");
  assert.equal(b.stage, "graduated");
});

await test("one building per token: downtown wins over New Town, else the deepest pool", async () => {
  const { city } = setup({ megafilter: (u) => (u.includes("rwa_stock") ? { data: [] } : { data: [pool("DeepDowntown", "Same", SOL, { reserve_in_usd: "90000" })] }) });
  city.onPool(pool("ShallowNew", "Same", SOL, { reserve_in_usd: "500000" }));
  await city.refreshDowntown();
  const bs = city.snapshot().buildings;
  assert.equal(bs.length, 1);
  assert.equal(bs[0].current_pool, "DeepDowntown");
  // A relay refresh of a downtown pool never demotes it to New Town.
  city.onPool(pool("DeepDowntown", "Same", SOL, { reserve_in_usd: "91000" }));
  assert.equal(city.snapshot().buildings[0].district, "downtown");
});

await test("collapse: tombstone with the pool's symbol, saved; the fallen building leaves after 10 min", async () => {
  const { city, statuses, saved, advance } = setup();
  city.onPool(pool("DyingPool", "DeadMint", SOL, { baseSym: "KITE" }));
  statuses.set("DyingPool", "collapsed");
  const d: Detection = {
    type: "collapse",
    building_id: "solana:DyingPool",
    tombstone: { id: "solana:DyingPool", lived_seconds: 70920, peak_liquidity_usd: 1_200_000, collapsed_at: "2026-12-13T12:00:00Z", tx: "TX", remover: "R" },
    ts: "2026-12-13T12:00:00Z",
  };
  city.onDetection(d);
  city.onDetection(d); // twice: one tombstone
  const snap = city.snapshot();
  assert.equal(snap.tombstones.length, 1);
  assert.equal(snap.tombstones[0].symbol, "KITE");
  assert.equal(snap.tombstones[0].lived_seconds, 70920);
  assert.equal(saved.length, 1);
  assert.equal(snap.buildings[0].status, "collapsed"); // still there, falling
  advance(11 * 60_000);
  assert.equal(city.snapshot().buildings.length, 0);
  assert.equal(city.snapshot().tombstones.length, 1);
});

await test("tick runs each refresh only when due; live refresh uses one multi-pool call per 50", async () => {
  const many = Array.from({ length: 20 }, (_, i) => pool(`D${i}`, `M${i}`, SOL));
  const { city, calls, advance } = setup({
    megafilter: (u) => (u.includes("rwa_stock") ? { data: [] } : u.includes("page=1") ? { data: many } : { data: [] }),
    multi: (u) => ({ data: u.split("/multi/")[1].split("?")[0].split(",").map((a) => pool(a, a.replace("D", "M"), SOL, { reserve_in_usd: "77777" })) }),
  });
  await city.tick();
  const first = calls.length;
  assert.ok(calls.some((u) => u.includes("/pools/multi/")), "live refresh ran");
  await city.tick();
  assert.equal(calls.length, first, "nothing due 0 s later");
  advance(2 * 60_000);
  await city.tick();
  assert.equal(calls.length, first + 1, "only the live refresh after 2 min");
  assert.equal(city.snapshot().buildings[0].liquidity_usd, 77777);
});

await test("budget: refreshes stop when the shared hourly call budget is used up", async () => {
  const { city, calls, setCalls } = setup({ megafilter: () => ({ data: [pool("P", "M", SOL)] }) });
  setCalls(100);
  await city.tick();
  assert.equal(calls.length, 0);
  assert.equal(city.stats().counts.skippedBudget > 0, true);
});

await test("downtown list is pruned: a pool that dropped out of the top list goes", async () => {
  let round = 0;
  const { city } = setup({
    megafilter: (u) => (u.includes("rwa_stock") ? { data: [] } : ++round === 1 ? { data: [pool("A", "MA", SOL), pool("B", "MB", SOL)] } : { data: [pool("A", "MA", SOL)] }),
  });
  await city.refreshDowntown();
  await city.refreshDowntown();
  assert.deepEqual(city.snapshot().buildings.map((b) => b.current_pool), ["A"]);
});

await test("tombstonesSince: only falls after the time, newest first", async () => {
  const { city } = setup();
  const mk = (id: string, at: string): Detection => ({
    type: "collapse",
    building_id: id,
    tombstone: { id, lived_seconds: 1, peak_liquidity_usd: 1, collapsed_at: at, tx: "T", remover: "R" },
    ts: at,
  });
  city.onDetection(mk("solana:OLD", "2026-12-12T00:00:00Z"));
  city.onDetection(mk("solana:NEW", "2026-12-13T11:00:00Z"));
  assert.deepEqual(city.tombstonesSince(Date.parse("2026-12-13T00:00:00Z")).map((t) => t.id), ["solana:NEW"]);
  assert.equal(city.tombstonesSince(0).length, 2);
});

const GARBAGE = { reserve_in_usd: "39000000000000", fdv_usd: "1700000000000000000", market_cap_usd: "1700000000000000000", transactions: { m5: { buys: 0, sells: 0 } } };

await test("sanity: fake pools with absurd numbers stay out of the snapshot; normal and scaffolding pools stay in", async () => {
  const { city } = setup({
    megafilter: (u) =>
      u.includes("rwa_stock")
        ? { data: [] }
        : {
            data: [
              pool("PoolBTC", "BtcMint", SOL, GARBAGE),
              pool("PoolTrading", "FakeMint", SOL, { reserve_in_usd: "3000000000", fdv_usd: "9000000000" }), // over the cap even though it trades
              pool("PoolOk", "OkMint", SOL, { reserve_in_usd: "250000", fdv_usd: "2000000", transactions: { m5: { buys: 8, sells: 4 } } }),
            ],
          },
  });
  await city.refreshDowntown();
  city.onPool(pool("PoolCurve", "CurveMint", SOL, { reserve_in_usd: "1500", fdv_usd: "9000", transactions: { m5: { buys: 0, sells: 0 } }, launchpad_details: { completed: false, graduation_percentage: 12 } }));
  const snap = city.snapshot();
  assert.deepEqual(snap.buildings.map((b) => b.current_pool).sort(), ["PoolCurve", "PoolOk"]);
  assert.equal(snap.buildings.find((b) => b.current_pool === "PoolCurve")?.status, "scaffolding");
  assert.equal(snap.buildings.some((b) => b.liquidity_usd > 100_000_000), false);
});

await test("sanity: pools that only hold their own supply (the 15 Dec Downtown) are hidden, a deep real pool stays", async () => {
  const { city } = setup({
    megafilter: (u) =>
      u.includes("rwa_stock")
        ? { data: [] }
        : {
            data: [
              pool("PoolAce", "AceMint", SOL, { reserve_in_usd: "91697200", fdv_usd: "91708335", transactions: { m5: { buys: 3, sells: 1 } } }),
              pool("PoolDeep", "DeepMint", SOL, { reserve_in_usd: "12000000", fdv_usd: "900000000" }),
            ],
          },
  });
  await city.refreshDowntown();
  assert.deepEqual(city.snapshot().buildings.map((b) => b.current_pool), ["PoolDeep"]);
});

await test("sanity: a fake pool of a token cannot take the token's slot from its real pool", async () => {
  const { city } = setup({
    megafilter: (u) =>
      u.includes("rwa_stock")
        ? { data: [] }
        : { data: [pool("PoolFake", "SameMint", SOL, GARBAGE), pool("PoolReal", "SameMint", SOL, { reserve_in_usd: "80000" })] },
  });
  await city.refreshDowntown();
  assert.deepEqual(city.snapshot().buildings.map((b) => b.current_pool), ["PoolReal"]);
});

await test("sanity: a pool whose refreshed numbers turn absurd leaves the snapshot", async () => {
  const { city, advance } = setup({
    megafilter: (u) => (u.includes("rwa_stock") ? { data: [] } : { data: [pool("D0", "M0", SOL)] }),
    multi: () => ({ data: [pool("D0", "M0", SOL, GARBAGE)] }),
  });
  await city.refreshDowntown();
  assert.equal(city.snapshot().buildings.length, 1);
  advance(1000);
  await city.refreshLive();
  assert.equal(city.snapshot().buildings.length, 0);
});

await test("sanity: counts per rule are logged after the first refresh and every 10 minutes, counts only", async () => {
  const lines: string[] = [];
  let t = Date.parse("2026-12-13T12:00:00Z");
  const city = createCity(
    {
      cg: async <T>(url: string) => (url.includes("megafilter") && !url.includes("rwa_stock") ? ({ data: [pool("PoolBTC", "BtcMint", SOL, GARBAGE), pool("PoolOk", "OkMint", SOL)] } as T) : ({ data: [] } as T)),
      now: () => t,
      callsThisHour: () => 0,
      log: (m) => lines.push(m),
    },
    { hourlyCallBudget: 100 },
  );
  await city.tick();
  const sanity = () => lines.filter((l) => l.startsWith("sanity filter"));
  assert.equal(sanity().length, 1);
  assert.match(sanity()[0], /hiding 1 pools: liquidity_cap=1 mcap_cap=0 mcap_to_liquidity=0 deep_but_no_trades=0/);
  assert.equal(/BtcMint|PoolBTC/.test(sanity()[0]), false, "no names or addresses in the log");
  t += 5 * 60_000;
  await city.tick();
  assert.equal(sanity().length, 1, "not again before 10 minutes");
  t += 5 * 60_000;
  await city.tick();
  assert.equal(sanity().length, 2);
});

console.log(`\n${passed} city tests passed`);
