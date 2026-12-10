// Run with: npm test   (fake numbers only; nothing here ever reaches the app)
import assert from "node:assert/strict";
import { Detector } from "./detector.js";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const min = (n: number) => n * 60_000;
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

test("pool seen first without launchpad info, then reported on the curve with zero reserve -> no collapse", () => {
  const d = new Detector();
  assert.equal(d.onSample({ poolId: "A", tokenMint: "M", ts: T0, reserveUsd: 24_000 }).length, 0);
  assert.equal(d.status("A"), "alive");
  const out = d.onSample({ poolId: "A", tokenMint: "M", ts: T0 + min(1), reserveUsd: 0, bondingCurve: true });
  assert.equal(out.length, 0);
  assert.equal(d.status("A"), "scaffolding");
});

test("that building still graduates cleanly once the destination is known", () => {
  const d = new Detector();
  d.onSample({ poolId: "A", tokenMint: "M", ts: T0, reserveUsd: 24_000 });
  d.onSample({ poolId: "A", tokenMint: "M", ts: T0 + min(1), reserveUsd: 0, bondingCurve: true });
  const out = d.onSample({ poolId: "A", tokenMint: "M", ts: T0 + min(2), reserveUsd: 0, bondingCurve: false, migratedToPool: "B" });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "graduate");
});

console.log(`\n${passed} curve tests passed`);
