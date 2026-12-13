// Your Block tests: holdings -> buildings, PnL join, no-key fallback, caching, holder alerts. No network.
import assert from "node:assert/strict";
import { type CgBalance, type CityBuilding, createBlock, rawToUi, type SeekerIdentity } from "./block.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const KITE = "KiteMint1111111111111111111111111111111111";
const DEEP_POOL = "solana:DeepPool";
const buildings: CityBuilding[] = [
  { id: "solana:ThinPool", token_mint: KITE, symbol: "KITE", status: "alive", liquidity_usd: 5_000 },
  { id: DEEP_POOL, token_mint: KITE, symbol: "KITE", status: "cracking", liquidity_usd: 80_000 },
  { id: "solana:Watched", token_mint: "W", symbol: "WTCH", status: "alive", liquidity_usd: 1 },
];
const balances: CgBalance[] = [
  { network: "solana", address: "So11111111111111111111111111111111111111112", token_type: "native", name: "Solana", symbol: "SOL", decimals: 9, balance_raw: "2500000000", balance: "2.5", price_usd: "180", value_usd: "450" },
  { network: "solana", address: KITE, token_type: "spl", name: "Kite", symbol: "KITE", decimals: 6, balance_raw: "1200000000000", balance: null, price_usd: "0.000176", value_usd: "211.2", h24_price_change_percentage: "-58" },
  { network: "solana", address: "NotInCity", token_type: "spl", name: "Other", symbol: "OTH", decimals: 0, balance_raw: "7", balance: "7", price_usd: null, value_usd: null },
];
const seekerId: SeekerIdentity = { name: "alice.skr", name_source: "primary", genesis: true, genesis_mint: "5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj" };

function setup(opts: { cgFails?: string; pnlFails?: boolean } = {}) {
  const calls: string[] = [];
  let t = 1_000;
  const block = createBlock({
    cg: async <T>(path: string) => {
      calls.push(path);
      if (opts.cgFails) throw new Error(opts.cgFails);
      if (path.includes("/pnl")) {
        if (opts.pnlFails) throw new Error("CoinGecko 500");
        return {
          data: {
            attributes: {
              total_realized_pnl_usd: "12.5",
              total_unrealized_pnl_usd: "-88",
              token_stats: [{ network: "solana", address: KITE, realized_pnl_usd: "0", unrealized_pnl_usd: "-88" }],
            },
          },
        } as T;
      }
      return { data: { attributes: { total_value_usd: "661.2", balances } } } as T;
    },
    buildings: async () => buildings,
    watched: () => ["solana:Watched", DEEP_POOL],
    seeker: async () => seekerId,
    now: () => t,
  });
  return { block, calls, advance: (ms: number) => (t += ms) };
}

await test("calls CoinGecko's wallet balances and PnL for Solana only", async () => {
  const { block, calls } = setup();
  await block.get({ wallet: WALLET });
  assert.deepEqual(calls.sort(), [
    `/onchain/wallets/${WALLET}/balances?networks=solana&per_page=100`,
    `/onchain/wallets/${WALLET}/pnl?networks=solana&per_page=300`,
  ]);
});

await test("holdings map to the token's deepest building, with PnL; buildings first", async () => {
  const { block } = setup();
  const b = await block.get({ wallet: WALLET });
  const kite = b.holdings![0];
  assert.equal(kite.building_id, DEEP_POOL);
  assert.equal(kite.status, "cracking");
  assert.equal(kite.balance, "1200000"); // from balance_raw / 10^6 when balance is null
  assert.equal(kite.value_usd, 211.2);
  assert.equal(kite.unrealized_pnl_usd, -88);
  assert.equal(b.holdings!.find((h) => h.native)!.building_id, null); // SOL is not a building
  assert.equal(b.holdings!.find((h) => h.mint === "NotInCity")!.building_id, null);
  assert.equal(b.total_value_usd, 661.2);
  assert.equal(b.total_unrealized_pnl_usd, -88);
  assert.equal(b.attribution, "Powered by CoinGecko API");
});

await test("Seeker ID and Genesis badge come back with the block", async () => {
  const { block } = setup();
  const b = await block.get({ wallet: WALLET });
  assert.deepEqual(b.seeker, seekerId);
});

await test("watched buildings are listed as not held, minus ones already held", async () => {
  const { block } = setup();
  const b = await block.get({ wallet: WALLET, deviceId: "dev-12345678" });
  assert.deepEqual(b.watched.map((w) => [w.building_id, w.held, w.symbol]), [["solana:Watched", false, "WTCH"]]);
});

await test("no wallet: watched only, no CoinGecko calls (judges before connecting)", async () => {
  const { block, calls } = setup();
  const b = await block.get({ deviceId: "dev-12345678" });
  assert.equal(b.holdings, null);
  assert.equal(b.watched.length, 2);
  assert.equal(calls.length, 0);
});

await test("no CoinGecko key: the block still loads and says why holdings are missing", async () => {
  const { block } = setup({ cgFails: "COINGECKO_API_KEY is not set" });
  const b = await block.get({ wallet: WALLET, deviceId: "dev-12345678" });
  assert.equal(b.holdings, null);
  assert.match(b.holdings_error!, /no CoinGecko key/);
  assert.equal(b.watched.length, 2);
  assert.deepEqual(b.seeker, seekerId);
});

await test("PnL failing does not hide holdings", async () => {
  const { block } = setup({ pnlFails: true });
  const b = await block.get({ wallet: WALLET });
  assert.equal(b.holdings!.length, 3);
  assert.equal(b.holdings![0].unrealized_pnl_usd, null);
});

await test("one CoinGecko fetch per wallet per minute; failures are not cached", async () => {
  const { block, calls, advance } = setup();
  await block.get({ wallet: WALLET });
  await block.get({ wallet: WALLET });
  assert.equal(calls.length, 2);
  advance(61_000);
  await block.get({ wallet: WALLET });
  assert.equal(calls.length, 4);

  const bad = setup({ cgFails: "CoinGecko 429" });
  await bad.block.get({ wallet: WALLET });
  await bad.block.get({ wallet: WALLET });
  assert.equal(bad.calls.length, 4, "a failed fetch is retried, not served from cache");
});

await test("holdersOf: a crack alert reaches wallets whose block holds that building", async () => {
  const { block } = setup();
  assert.equal(block.holdersOf(DEEP_POOL).size, 0);
  await block.get({ wallet: WALLET });
  assert.deepEqual([...block.holdersOf(DEEP_POOL)], [WALLET]);
  assert.equal(block.holdersOf("solana:Watched").size, 0);
});

await test("rawToUi is exact", () => {
  assert.equal(rawToUi("1200000000000", 6), "1200000");
  assert.equal(rawToUi("5", 9), "0.000000005");
  assert.equal(rawToUi(null, 6), "0");
});

console.log(`\n${passed} block tests passed`);
