// Run with: npm test. Fixtures follow CoinGecko's documented response shapes.
import assert from "node:assert/strict";
import { liquidityEventToRemove, parseNewTokenMessage, poolToSample } from "./adapter.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

const SOL = "solana_So11111111111111111111111111111111111111112";
const NOW = Date.parse("2026-12-10T10:00:00Z");

test("graduated launchpad pool -> sample with migration pointer", () => {
  const s = poolToSample(
    {
      id: "solana_E6RbuozUjZshXH3sRKgCaoXPzfc7EMFiyu4HRxf6ERrH",
      attributes: {
        address: "E6RbuozUjZshXH3sRKgCaoXPzfc7EMFiyu4HRxf6ERrH",
        reserve_in_usd: "13843.8176",
        pool_created_at: "2025-11-03T00:11:28Z",
        launchpad_details: { graduation_percentage: 100, completed: true, migrated_destination_pool_address: "FDrY5i5kuadZ1ik8gPS26qjj9Rw9mpufXMegGC2HNSP7" },
      },
      relationships: { base_token: { data: { id: "solana_8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump" } }, quote_token: { data: { id: SOL } } },
    },
    NOW,
  );
  assert.ok(s);
  assert.equal(s.poolId, "E6RbuozUjZshXH3sRKgCaoXPzfc7EMFiyu4HRxf6ERrH");
  assert.equal(s.tokenMint, "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump");
  assert.equal(s.reserveUsd, 13843.8176);
  assert.equal(s.bondingCurve, false);
  assert.equal(s.migratedToPool, "FDrY5i5kuadZ1ik8gPS26qjj9Rw9mpufXMegGC2HNSP7");
  assert.equal(s.poolCreatedAt, Date.parse("2025-11-03T00:11:28Z"));
});

test("pool still on the curve -> bondingCurve true, no pointer", () => {
  const s = poolToSample(
    {
      attributes: { address: "CURVE1", reserve_in_usd: "4000", launchpad_details: { graduation_percentage: 40, completed: false, migrated_destination_pool_address: null } },
      relationships: { base_token: { data: { id: "solana_TOKENX" } }, quote_token: { data: { id: SOL } } },
    },
    NOW,
  );
  assert.ok(s);
  assert.equal(s.bondingCurve, true);
  assert.equal(s.migratedToPool, undefined);
});

test("graduated but destination unknown -> stays on the curve (never a collapse)", () => {
  const s = poolToSample(
    {
      attributes: { address: "A", reserve_in_usd: "0", launchpad_details: { completed: true, migrated_destination_pool_address: null } },
      relationships: { base_token: { data: { id: "solana_TOKENZ" } }, quote_token: { data: { id: SOL } } },
    },
    NOW,
  );
  assert.ok(s);
  assert.equal(s.bondingCurve, true);
  assert.equal(s.migratedToPool, undefined);
});

test("regular DEX pool -> no launchpad fields", () => {
  const s = poolToSample(
    {
      attributes: { address: "ORCA1", reserve_in_usd: "425164.8201" },
      relationships: { base_token: { data: { id: "solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" } }, quote_token: { data: { id: SOL } } },
    },
    NOW,
  );
  assert.ok(s);
  assert.equal(s.bondingCurve, undefined);
  assert.equal(s.migratedToPool, undefined);
});

test("SOL/X pool is assigned to X, not to SOL", () => {
  const s = poolToSample(
    { attributes: { address: "P", reserve_in_usd: "100" }, relationships: { base_token: { data: { id: SOL } }, quote_token: { data: { id: "solana_TOKENY" } } } },
    NOW,
  );
  assert.equal(s?.tokenMint, "TOKENY");
});

test("pool with no reserve -> null", () => {
  assert.equal(poolToSample({ attributes: { address: "P" }, relationships: { base_token: { data: { id: "solana_T" } } } }, NOW), null);
});

const EVENT = {
  id: "solana_457611113_ya1E_20_1792148006",
  attributes: {
    tx_hash: "FAKE_TX_HASH_FOR_TESTS",
    tx_from_address: "8wUyLahcTw85GWGxsXWNgPF7DEbMPH45zpkjJnxPYrNP",
    block_timestamp: "2026-10-16T10:53:26Z",
    kind: "remove",
    volume_in_usd: "38593.231589",
  },
};

test("remove liquidity event -> RemoveEvent", () => {
  const r = liquidityEventToRemove("POOL1", EVENT);
  assert.ok(r);
  assert.equal(r.poolId, "POOL1");
  assert.equal(r.tx, EVENT.attributes.tx_hash);
  assert.equal(r.remover, "8wUyLahcTw85GWGxsXWNgPF7DEbMPH45zpkjJnxPYrNP");
  assert.equal(r.amountUsd, 38593.231589);
  assert.equal(r.ts, Date.parse("2026-10-16T10:53:26Z"));
});

test("add liquidity event is ignored", () => {
  assert.equal(liquidityEventToRemove("POOL1", { ...EVENT, attributes: { ...EVENT.attributes, kind: "add" } }), null);
});

test("new token messages: launchpad_new, graduated, dex_new", () => {
  const n = parseNewTokenMessage('{"c":"G4","ty":"launchpad_new","n":"solana","ta":"TOK1","tn":"GIGACAT","tsy":"GIGACAT","pa":"POOLA","fpa":null,"t":1796616643}');
  assert.equal(n?.type, "launchpad_new");
  assert.equal(n?.pool, "POOLA");
  assert.equal(n?.fromPool, null);
  assert.equal(n?.ts, 1796616643000);
  const g = parseNewTokenMessage('{"c":"G4","ty":"launchpad_graduated","n":"solana","ta":"TOK2","tsy":null,"pa":"POOLB","fpa":"POOLA","t":1796616848}');
  assert.equal(g?.type, "launchpad_graduated");
  assert.equal(g?.pool, "POOLB");
  assert.equal(g?.fromPool, "POOLA");
  assert.equal(g?.symbol, null);
  assert.equal(parseNewTokenMessage('{"ty":"dex_new","n":"solana","ta":"T3","pa":"P3","fpa":null,"t":1}')?.type, "dex_new");
});

test("graduation with unknown destination keeps pool null", () => {
  const g = parseNewTokenMessage('{"ty":"launchpad_graduated","n":"solana","ta":"T","pa":null,"fpa":"POOLA","t":5}');
  assert.equal(g?.pool, null);
  assert.equal(g?.fromPool, "POOLA");
});

test("noise is ignored: bad JSON, welcome, other network", () => {
  assert.equal(parseNewTokenMessage("not json"), null);
  assert.equal(parseNewTokenMessage('{"type":"welcome","sid":"x"}'), null);
  assert.equal(parseNewTokenMessage('{"ty":"dex_new","n":"base","ta":"T","pa":"P","t":1}'), null);
});

console.log(`\n${passed} adapter tests passed`);
