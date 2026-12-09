// Run with: npm test   (uses fake numbers only; nothing here ever reaches the app)
import assert from "node:assert/strict";
import { Detector } from "./detector.js";

const T0 = Date.parse("2026-12-09T12:00:00Z");
const min = (n: number) => n * 60_000;
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}
const sample = (poolId: string, mint: string, t: number, reserveUsd: number, created?: number) =>
  ({ poolId, tokenMint: mint, ts: T0 + t, reserveUsd, poolCreatedAt: created });
const remove = (poolId: string, t: number, amountUsd?: number) =>
  ({ poolId, ts: T0 + t, tx: "FAKE_TX", remover: "FAKE_REMOVER", amountUsd });

test("62% drop in 4 min with a remove event -> crack", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("A", "M", min(4), 38_000));
  const out = d.onRemoveEvent(remove("A", min(4), 62_000));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "crack");
  if (out[0].type === "crack") {
    assert.equal(out[0].liquidity_change_pct, -62);
    assert.equal(out[0].window_min, 4);
    assert.equal(out[0].building_id, "solana:A");
  }
  assert.equal(d.status("A"), "cracking");
});

test("40% drop -> no crack", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("A", "M", min(4), 60_000));
  assert.equal(d.onRemoveEvent(remove("A", min(4), 40_000)).length, 0);
  assert.equal(d.status("A"), "alive");
});

test("62% drop but no remove event -> no crack, then crack once one arrives", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  assert.equal(d.onSample(sample("A", "M", min(4), 38_000)).length, 0);
  assert.equal(d.onRemoveEvent(remove("A", min(5), 10_000)).length, 1);
});

test("crack fires only once", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("A", "M", min(4), 38_000));
  assert.equal(d.onRemoveEvent(remove("A", min(4), 62_000)).length, 1);
  assert.equal(d.onSample(sample("A", "M", min(5), 30_000)).length, 0);
});

test("old drop outside the 15 min window -> no crack", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("A", "M", min(20), 38_000));
  assert.equal(d.onRemoveEvent(remove("A", min(20), 62_000)).length, 0);
});

test("reserve under $1,000 -> collapse with tombstone", () => {
  const d = new Detector();
  const created = T0 - 19 * 3_600_000 - min(42);
  d.onSample(sample("A", "M", 0, 1_200_000, created));
  const out = d.onSample(sample("A", "M", min(60), 800));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "collapse");
  if (out[0].type === "collapse") {
    assert.equal(out[0].tombstone.peak_liquidity_usd, 1_200_000);
    assert.equal(out[0].tombstone.lived_seconds, 19 * 3600 + 42 * 60 + 60 * 60);
  }
  assert.equal(d.status("A"), "collapsed");
});

test("90% removed in one event -> collapse", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  const out = d.onRemoveEvent(remove("A", min(1), 95_000));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "collapse");
});

test("migration to another pool of the same token -> no crack", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("B", "M", 0, 5_000));
  d.onSample(sample("B", "M", min(4), 70_000)); // liquidity moved to pool B
  d.onSample(sample("A", "M", min(4), 38_000));
  assert.equal(d.onRemoveEvent(remove("A", min(4), 62_000)).length, 0);
  assert.equal(d.status("A"), "alive");
});

test("same scenario with the migration filter off -> crack", () => {
  const d = new Detector({ migrationFilter: false });
  d.onSample(sample("A", "M", 0, 100_000));
  d.onSample(sample("B", "M", 0, 5_000));
  d.onSample(sample("B", "M", min(4), 70_000));
  d.onSample(sample("A", "M", min(4), 38_000));
  assert.equal(d.onRemoveEvent(remove("A", min(4), 62_000)).length, 1);
});

console.log(`\n${passed} tests passed`);
