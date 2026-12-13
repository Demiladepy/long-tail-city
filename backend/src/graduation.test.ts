// Run with: npm test   (fake numbers only; nothing here ever reaches the app)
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
type Extra = { bondingCurve?: boolean; migratedToPool?: string };
const sample = (poolId: string, mint: string, t: number, reserveUsd: number, extra: Extra = {}) =>
  ({ poolId, tokenMint: mint, ts: T0 + t, reserveUsd, ...extra });
const remove = (poolId: string, t: number, amountUsd?: number) =>
  ({ poolId, ts: T0 + t, tx: "FAKE_TX", remover: "FAKE_REMOVER", amountUsd });

test("token on a bonding curve starts as scaffolding", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 4_000, { bondingCurve: true }));
  assert.equal(d.status("A"), "scaffolding");
});

test("scaffolding is never cracked or collapsed", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 90_000, { bondingCurve: true }));
  assert.equal(d.onSample(sample("A", "M", min(4), 500, { bondingCurve: true })).length, 0);
  assert.equal(d.onRemoveEvent(remove("A", min(4), 89_500)).length, 0);
  assert.equal(d.status("A"), "scaffolding");
});

test("pointer to a new pool -> graduate, never collapse", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 90_000, { bondingCurve: true }));
  const out = d.onSample(sample("A", "M", min(5), 0, { bondingCurve: true, migratedToPool: "B" }));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "graduate");
  if (out[0].type === "graduate") {
    assert.equal(out[0].building_id, "solana:A");
    assert.equal(out[0].from_pool, "A");
    assert.equal(out[0].to_pool, "B");
    assert.equal(out[0].source, "pointer");
  }
  assert.equal(d.status("A"), "alive");
  assert.equal(d.status("B"), "alive");
});

test("stale samples and remove events on the retired pool are ignored", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 90_000, { bondingCurve: true }));
  d.onSample(sample("A", "M", min(5), 0, { migratedToPool: "B" }));
  assert.equal(d.onSample(sample("A", "M", min(6), 0)).length, 0);
  assert.equal(d.onRemoveEvent(remove("A", min(6), 90_000)).length, 0);
  assert.equal(d.status("A"), "alive");
});

test("new pool for a token still on the curve -> inferred graduation", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 90_000, { bondingCurve: true }));
  const out = d.onSample(sample("B", "M", min(5), 60_000));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "graduate");
  if (out[0].type === "graduate") {
    assert.equal(out[0].source, "inferred");
    assert.equal(out[0].building_id, "solana:A");
    assert.equal(out[0].to_pool, "B");
  }
});

test("after graduating, the building can still crack, under its stable id", () => {
  const d = new Detector();
  d.onSample(sample("A", "M", 0, 90_000, { bondingCurve: true }));
  d.onSample(sample("A", "M", min(5), 0, { migratedToPool: "B" }));
  d.onSample(sample("B", "M", min(6), 100_000));
  d.onSample(sample("B", "M", min(10), 38_000));
  const out = d.onRemoveEvent(remove("B", min(10), 62_000));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "crack");
  if (out[0].type === "crack") assert.equal(out[0].building_id, "solana:A");
});

test("a normal pool is unaffected: no graduation, still alive", () => {
  const d = new Detector();
  assert.equal(d.onSample(sample("A", "M", 0, 100_000)).length, 0);
  assert.equal(d.status("A"), "alive");
});

console.log(`\n${passed} graduation tests passed`);
