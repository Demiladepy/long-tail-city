// Sanity filter tests: every rule boundary, missing values, real-world examples. No network.
import assert from "node:assert/strict";
import {
  DEAD_POOL_MIN_LIQUIDITY_USD,
  MAX_LIQUIDITY_USD,
  MAX_MCAP_TO_LIQUIDITY,
  MAX_MCAP_USD,
  OWN_SUPPLY_MIN_LIQUIDITY_USD,
  isPlausiblePool,
  rejectReason,
} from "./sanity.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

test("liquidity cap: at the cap is fine, above it is rejected", () => {
  assert.equal(rejectReason({ liquidity_usd: MAX_LIQUIDITY_USD, mcap_usd: 1e9, trades_5m: 5 }), null);
  assert.equal(rejectReason({ liquidity_usd: MAX_LIQUIDITY_USD + 1, mcap_usd: 1e6, trades_5m: 5 }), "liquidity_cap");
});

test("mcap cap: at the cap is fine, above it is rejected (only reachable when liquidity is missing or 0; otherwise the ratio rule fires first)", () => {
  assert.equal(rejectReason({ liquidity_usd: null, mcap_usd: MAX_MCAP_USD, trades_5m: 5 }), null);
  assert.equal(rejectReason({ liquidity_usd: null, mcap_usd: MAX_MCAP_USD + 1, trades_5m: 5 }), "mcap_cap");
  assert.equal(rejectReason({ liquidity_usd: 0, mcap_usd: MAX_MCAP_USD + 1, trades_5m: 5 }), "mcap_cap");
  assert.equal(rejectReason({ liquidity_usd: MAX_LIQUIDITY_USD, mcap_usd: MAX_MCAP_USD, trades_5m: 5 }), "mcap_to_liquidity");
});

test("mcap to liquidity: exactly the ratio is fine, above it is rejected; needs both values above 0", () => {
  assert.equal(rejectReason({ liquidity_usd: 10_000, mcap_usd: 10_000 * MAX_MCAP_TO_LIQUIDITY, trades_5m: 3 }), null);
  assert.equal(rejectReason({ liquidity_usd: 10_000, mcap_usd: 10_000 * MAX_MCAP_TO_LIQUIDITY + 1, trades_5m: 3 }), "mcap_to_liquidity");
  assert.equal(rejectReason({ liquidity_usd: 0, mcap_usd: 5e9, trades_5m: 3 }), null, "zero liquidity: no ratio");
  assert.equal(rejectReason({ liquidity_usd: 5_000, mcap_usd: 0, trades_5m: 3 }), null, "zero mcap: no ratio");
});

test("deep but no trades: below the depth is fine, at the depth with zero trades is rejected, with trades is fine", () => {
  assert.equal(rejectReason({ liquidity_usd: DEAD_POOL_MIN_LIQUIDITY_USD - 1, mcap_usd: 1e8, trades_5m: 0 }), null);
  assert.equal(rejectReason({ liquidity_usd: DEAD_POOL_MIN_LIQUIDITY_USD, mcap_usd: 1e8, trades_5m: 0 }), "deep_but_no_trades");
  assert.equal(rejectReason({ liquidity_usd: DEAD_POOL_MIN_LIQUIDITY_USD, mcap_usd: 1e8, trades_5m: 1 }), null);
});

test("missing values never trigger a rule and are never invented", () => {
  assert.equal(rejectReason({}), null);
  assert.equal(rejectReason({ liquidity_usd: null, mcap_usd: null, trades_5m: null }), null);
  assert.equal(rejectReason({ liquidity_usd: NaN, mcap_usd: Infinity, trades_5m: undefined }), null);
  assert.equal(rejectReason({ liquidity_usd: 50_000_000, mcap_usd: 2e8, trades_5m: null }), null, "unknown trades is not zero trades");
  assert.equal(rejectReason({ liquidity_usd: 50_000_000, mcap_usd: 2e8, trades_5m: undefined }), null);
});

test("own supply pool: a deep pool worth as much as its token is rejected; small launches and normal deep pools are fine", () => {
  assert.equal(rejectReason({ liquidity_usd: 91_697_200, mcap_usd: 91_708_335, trades_5m: 4 }), "own_supply_pool");
  assert.equal(rejectReason({ liquidity_usd: OWN_SUPPLY_MIN_LIQUIDITY_USD, mcap_usd: 1e6, trades_5m: 4 }), "own_supply_pool");
  assert.equal(rejectReason({ liquidity_usd: OWN_SUPPLY_MIN_LIQUIDITY_USD - 1, mcap_usd: 1e6, trades_5m: 4 }), null, "small pool");
  assert.equal(rejectReason({ liquidity_usd: 20_000_000, mcap_usd: 400_000_000, trades_5m: 90 }), null);
  assert.equal(rejectReason({ liquidity_usd: 20_000_000, mcap_usd: 0, trades_5m: 90 }), null, "unknown market cap");
});

test("the BTC example (about $39 trillion, no trades) is rejected", () => {
  assert.equal(isPlausiblePool({ liquidity_usd: 39e12, mcap_usd: 1.7e18, trades_5m: 0 }), false);
  assert.equal(isPlausiblePool({ liquidity_usd: 2e9, mcap_usd: 5e9, trades_5m: 7 }), false, "trading but over the cap");
});

test("a normal pool ($250k liquidity, 12 trades) is accepted", () => {
  assert.equal(isPlausiblePool({ liquidity_usd: 250_000, mcap_usd: 3_000_000, trades_5m: 12 }), true);
});

test("a small launchpad scaffolding pool is accepted, even with no trades or no market cap", () => {
  assert.equal(isPlausiblePool({ liquidity_usd: 1_500, mcap_usd: 12_000, trades_5m: 0 }), true);
  assert.equal(isPlausiblePool({ liquidity_usd: 1_500, mcap_usd: 0, trades_5m: 0 }), true);
});

console.log(`\n${passed} sanity tests passed`);
