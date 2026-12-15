// Check card tests. Fixtures follow CoinGecko's documented shapes (pool, token info, top holders, insights). No network.
import assert from "node:assert/strict";
import type { Building } from "./city.js";
import { CheckError, createCheck, readAuthority, verdictFor } from "./check.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const NOW = Date.parse("2026-12-14T12:00:00Z");
const building = (over: Partial<Building> = {}): Building => ({
  id: "solana:POOL1",
  current_pool: "POOL1",
  token_mint: "MINT1",
  symbol: "KITE",
  name: "Kite",
  district: "outskirts",
  mcap_usd: 1_000_000,
  liquidity_usd: 84_000,
  change_24h_pct: 3,
  trades_5m: 10,
  pool_created_at: "2026-12-12T12:00:00Z",
  status: "alive",
  live: true,
  updated_at: new Date(NOW).toISOString(),
  stage: "dex",
  bonding_pct: null,
  migrated_to: null,
  price_usd: 0.01,
  is_stock: false,
  issuer: null,
  flags: { is_nsfw: false },
  ...over,
});

function setup(o: { b?: Building | null; info?: Record<string, unknown> | null; pool?: Record<string, unknown> | null; coinId?: string | null; insight?: unknown; chain?: { mintAuthority: string | null; freezeAuthority: string | null }; over?: boolean; life?: Parameters<typeof createCheck>[0]["life"] } = {}) {
  const calls: string[] = [];
  let t = NOW;
  const check = createCheck({
    life: o.life,
    now: () => t,
    building: async () => (o.b === undefined ? building() : o.b),
    overBudget: () => o.over ?? false,
    mintAccount: o.chain ? async () => o.chain : undefined,
    cg: async <T>(url: string) => {
      calls.push(url);
      if (url.includes("/pools/")) {
        if (o.pool === null) throw new Error("CoinGecko 500");
        return {
          data: { attributes: { reserve_in_usd: "84000.5", pool_created_at: "2026-12-12T12:00:00Z", volume_usd: { h24: "143935.27" }, transactions: { h24: { buys: 2746, sells: 1689, buyers: 1018, sellers: 821, unique_traders: 1040 } }, ...(o.pool ?? {}) } },
          included: [{ id: "solana_MINT1", attributes: { address: "MINT1", symbol: "KITE", coingecko_coin_id: o.coinId === undefined ? null : o.coinId } }],
        } as T;
      }
      if (url.endsWith("/info")) {
        if (o.info === null) throw new Error("CoinGecko 500");
        return { data: { attributes: { mint_authority: "no", freeze_authority: "no", holders: { count: 19901, distribution_percentage: { top_10: "32.9547", "11_20": "7.14", "21_40": "9.5", rest: "50.4" } }, ...(o.info ?? {}) } } } as T;
      }
      if (url.includes("/top_holders")) {
        return { data: { attributes: { holders: [{ rank: 1, address: "HOLDER1", label: "Raydium", percentage: "31.0041" }, { rank: 2, address: "HOLDER2", label: null, percentage: "1.2" }] } } } as T;
      }
      if (url.startsWith("/insights")) return (o.insight ?? []) as T;
      throw new Error("unexpected " + url);
    },
  });
  return { check, calls, advance: (ms: number) => (t += ms) };
}

await test("life expectancy: shown for a new pool, never asked for an old one; large liquidity reads in millions", async () => {
  const est = { horizon_hours: 6, observed_survival_pct: 90, median_hours: null, sample_size: 300, since: "2026-12-12T00:00:00Z", basis: [], note: "", track_record: null };
  let asked = 0;
  const life = () => (asked++, est);
  const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  const young = await setup({ life, pool: { pool_created_at: at(5) } }).check.get(building().id);
  assert.equal(young.life_expectancy?.sample_size, 300);
  const old = await setup({ life, pool: { pool_created_at: at(24_000), reserve_in_usd: "1271282" } }).check.get(building().id);
  assert.equal(old.life_expectancy, null);
  assert.equal(asked, 1);
  assert.ok(old.reasons.some((r) => r.includes("$1.3M")), old.reasons.join());
});

await test("authority values: 'no' is revoked, 'yes' or an address is active, anything else unknown", () => {
  assert.equal(readAuthority("no"), "revoked");
  assert.equal(readAuthority("yes"), "active");
  assert.equal(readAuthority("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"), "active");
  assert.equal(readAuthority(null), "unknown");
  assert.equal(readAuthority("maybe"), "unknown");
});

await test("verdict rules (plan §8): blocked, caution and pass with plain reasons", () => {
  const base = { liquidity_usd: 84_000, mint_authority: "revoked", freeze_authority: "revoked", collapsed: false, is_stock: false, pool_age_hours: 48, top10_holders_pct: 30 } as const;
  assert.equal(verdictFor(base).verdict, "pass");
  assert.equal(verdictFor({ ...base, liquidity_usd: 9_000 }).verdict, "blocked");
  assert.equal(verdictFor({ ...base, mint_authority: "active" }).verdict, "blocked");
  assert.equal(verdictFor({ ...base, freeze_authority: "active" }).verdict, "blocked");
  assert.equal(verdictFor({ ...base, collapsed: true }).verdict, "blocked");
  assert.equal(verdictFor({ ...base, is_stock: true }).verdict, "blocked");
  assert.equal(verdictFor({ ...base, liquidity_usd: 30_000 }).verdict, "caution");
  assert.equal(verdictFor({ ...base, pool_age_hours: 5 }).verdict, "caution");
  assert.equal(verdictFor({ ...base, top10_holders_pct: 61 }).verdict, "caution");
  assert.equal(verdictFor({ ...base, mint_authority: "unknown" }).verdict, "caution");
  const b = verdictFor({ ...base, liquidity_usd: 9_000, pool_age_hours: 5 });
  assert.equal(b.reasons[0], "Liquidity under $10k ($9k)"); // most serious first
  assert.ok(b.reasons.includes("Pool is under 24 hours old (5h)"));
});

await test("live card: pool facts, authorities, holder spread, top holders, Sturdy", async () => {
  const { check, calls } = setup();
  const c = await check.get("solana:POOL1");
  assert.equal(c.liquidity_usd, 84000.5);
  assert.equal(c.pool_age_hours, 48);
  assert.equal(c.trades_24h, 4435);
  assert.equal(c.unique_traders_24h, 1040);
  assert.equal(c.volume_24h_usd, 143935.27);
  assert.equal(c.mint_authority, "revoked");
  assert.equal(c.freeze_authority, "revoked");
  assert.equal(c.authority_source, "coingecko");
  assert.equal(c.holders_count, 19901);
  assert.equal(c.top10_holders_pct, 32.9547);
  assert.deepEqual(c.top_holders[0], { address: "HOLDER1", label: "Raydium", percentage: 31.0041 });
  assert.equal(c.verdict, "pass");
  assert.equal(c.label, "Sturdy");
  assert.equal(c.insight, null);
  assert.equal(c.life_expectancy, null);
  assert.equal(c.attribution, "Powered by CoinGecko API");
  assert.match(c.disclaimer, /not financial advice/);
  assert.ok(calls.includes("/onchain/networks/solana/pools/POOL1?include=base_token,quote_token"));
  assert.ok(calls.includes("/onchain/networks/solana/tokens/MINT1/info"));
  assert.ok(calls.includes("/onchain/networks/solana/tokens/MINT1/top_holders?holders=10"));
  assert.ok(!calls.some((u) => u.startsWith("/insights")), "no insight call without a CoinGecko coin id");
});

await test("active mint authority makes it Fragile", async () => {
  const { check } = setup({ info: { mint_authority: "yes" } });
  const c = await check.get("solana:POOL1");
  assert.equal(c.verdict, "blocked");
  assert.equal(c.label, "Fragile");
  assert.equal(c.reasons[0], "Mint authority not revoked: more tokens can be created");
});

await test("unknown authority on CoinGecko is read from the mint account on-chain", async () => {
  const { check } = setup({ info: { mint_authority: null, freeze_authority: null }, chain: { mintAuthority: null, freezeAuthority: "FREEZER" } });
  const c = await check.get("solana:POOL1");
  assert.equal(c.mint_authority, "revoked");
  assert.equal(c.freeze_authority, "active");
  assert.equal(c.authority_source, "chain");
  assert.equal(c.verdict, "blocked");
});

await test("insight: fetched for listed coins, shown with its date", async () => {
  const { check, calls } = setup({ coinId: "kite", insight: [{ title: "Volume up 4x", description: "After a listing.", related_coin_ids: ["kite"], posted_at: "2026-12-14T09:00:00Z" }] });
  const c = await check.get("solana:POOL1");
  assert.ok(calls.includes("/insights?coin_id=kite&per_page=1"));
  assert.deepEqual(c.insight, { title: "Volume up 4x", description: "After a listing.", posted_at: "2026-12-14T09:00:00Z" });
});

await test("cache: one set of CoinGecko calls per building per 5 minutes", async () => {
  const { check, calls, advance } = setup();
  await check.get("solana:POOL1");
  const n = calls.length;
  await check.get("solana:POOL1");
  assert.equal(calls.length, n);
  advance(5 * 60_000 + 1);
  await check.get("solana:POOL1");
  assert.equal(calls.length, n * 2);
});

await test("CoinGecko partly down: card still answers, unknowns become caution, and it is not cached", async () => {
  const { check, calls } = setup({ info: null, pool: null });
  const c = await check.get("solana:POOL1");
  assert.equal(c.mint_authority, "unknown");
  assert.equal(c.verdict, "caution");
  assert.equal(c.liquidity_usd, 84_000); // from the snapshot
  const n = calls.length;
  await check.get("solana:POOL1");
  assert.ok(calls.length > n, "retried, not served from cache");
});

await test("unknown building is 404; over budget with nothing cached is 503", async () => {
  await assert.rejects(setup({ b: null }).check.get("solana:NOPE"), (e: CheckError) => e.status === 404);
  await assert.rejects(setup({ over: true }).check.get("solana:POOL1"), (e: CheckError) => e.status === 503);
});

await test("stocks are view-only and collapsed buildings are Fragile", async () => {
  assert.equal((await setup({ b: building({ is_stock: true }) }).check.get("x")).reasons[0], "Tokenized stocks are view-only in Long Tail City");
  assert.equal((await setup({ b: building({ status: "collapsed" }) }).check.get("x")).verdict, "blocked");
});

console.log(`\n${passed} check tests passed`);
