// Run with: npm test   (fake numbers only; nothing here ever reaches the app)
import assert from "node:assert/strict";
import { Detector } from "./detector.js";

const T0 = Date.parse("2026-12-11T12:00:00Z");
const min = (n: number) => n * 60_000;
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}
const sample = (poolId: string, t: number, reserveUsd: number) =>
  ({ poolId, tokenMint: "M" + poolId, ts: T0 + t, reserveUsd });
const remove = (poolId: string, t: number, amountUsd: number) =>
  ({ poolId, ts: T0 + t, tx: "FAKE_TX", remover: "FAKE_REMOVER", amountUsd });

test("a pool first seen under $1,000 is dust, not a collapse", () => {
  const d = new Detector();
  assert.equal(d.onSample(sample("A", 0, 500)).length, 0);
  assert.equal(d.status("A"), "alive");
});

test("a pool that only ever reached $3,000 never cracks or collapses", () => {
  const d = new Detector();
  d.onSample(sample("A", 0, 3_000));
  d.onSample(sample("A", min(3), 400));
  assert.equal(d.onRemoveEvent(remove("A", min(3), 2_600)).length, 0);
  assert.equal(d.status("A"), "alive");
});

test("a pool that reached $6,000 and fell under $1,000 collapses", () => {
  const d = new Detector();
  d.onSample(sample("A", 0, 6_000));
  const out = d.onSample(sample("A", min(3), 800));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "collapse");
});

test("the threshold is configurable", () => {
  const d = new Detector({ minPeakUsd: 0 });
  const out = d.onSample(sample("A", 0, 500));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "collapse");
});

console.log(`\n${passed} dust tests passed`);
