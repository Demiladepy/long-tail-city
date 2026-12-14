// Obituary tests: yesterday's window, facts, untrusted symbols, PNG output.
import assert from "node:assert/strict";
import { buildObituary, cleanSymbol, dayBefore, formatLived, obituaryPng, obituarySvg } from "./obituary.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok  ${name}`);
  passed++;
}
const now = Date.parse("2026-12-15T09:00:00Z");
const t = (id: string, symbol: string, h: number | null, peak: number, at: string) => ({
  id, symbol, lived_seconds: h == null ? null : h * 3600, peak_liquidity_usd: peak, collapsed_at: at, tx: "T", remover: "R",
});

await test("only yesterday (UTC) counts", () => {
  assert.equal(dayBefore(now).date, "2026-12-14");
  const o = buildObituary([t("a", "A", 1, 10, "2026-12-14T00:00:00Z"), t("b", "B", 1, 10, "2026-12-13T23:59:59Z"), t("c", "C", 1, 10, "2026-12-15T00:00:00Z")], now);
  assert.equal(o.count, 1);
});

await test("facts: totals, shortest, longest, biggest by peak", () => {
  const o = buildObituary([t("a", "A", 5, 1e6, "2026-12-14T03:00:00Z"), t("b", "B", 0.5, 4e4, "2026-12-14T04:00:00Z"), t("c", "C", 30, 3e5, "2026-12-14T05:00:00Z"), t("d", "D", null, 1, "2026-12-14T06:00:00Z")], now);
  assert.equal(o.total_peak_liquidity_usd, 1_340_001);
  assert.equal(o.shortest!.symbol, "B");
  assert.equal(o.longest!.symbol, "C");
  assert.deepEqual(o.biggest.map((b) => b.symbol), ["A", "C", "B", "D"]);
});

await test("untrusted symbols: control and bidi characters stripped, length capped, escaped in SVG", () => {
  assert.equal(cleanSymbol("AB‮C\u0000"), "ABC");
  assert.equal(cleanSymbol("X".repeat(40)).length, 14);
  const svg = obituarySvg(buildObituary([t("a", "<script>&", 1, 10, "2026-12-14T01:00:00Z")], now));
  assert.ok(!svg.includes("<script>"));
  assert.ok(svg.includes("&lt;script&gt;&amp;"));
});

await test("never uses accusing words; always attributed", () => {
  const svg = obituarySvg(buildObituary([t("a", "A", 1, 10, "2026-12-14T01:00:00Z")], now)).toLowerCase();
  for (const w of ["rug", "scam", "fraud", "honeypot"]) assert.ok(!svg.includes(w), w);
  assert.ok(svg.includes("powered by coingecko api"));
});

await test("lifespans read plainly", () => {
  assert.equal(formatLived(1440), "24m");
  assert.equal(formatLived(5 * 3600 + 720), "5h 12m");
  assert.equal(formatLived(3 * 86400), "3d 0h");
  assert.equal(formatLived(null), "lifespan unknown");
});

await test("renders a 1200x675 PNG, also for a quiet day and mock data", () => {
  for (const o of [buildObituary([], now), buildObituary([t("a", "A", 1, 10, "2026-12-14T01:00:00Z")], now, "mock")]) {
    const png = obituaryPng(o);
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 675);
  }
});

console.log(`\n${passed} obituary tests passed`);
