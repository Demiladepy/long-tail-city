// Survival store tests: Kaplan–Meier by hand, censoring, minimum samples, cohorts, track record.
import assert from "node:assert/strict";
import { bandFor, createSurvival, kaplanMeier, MIN_COHORT } from "./survival.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  console.log(`ok  ${name}`);
  passed++;
}
const H = 3_600_000;

await test("kaplanMeier matches a worked example, with censoring", () => {
  // Deaths at 1h, 2h; censored at 1.5h, 3h. At risk: 4 -> S(1h)=3/4; censor leaves 2 at 2h -> S=3/4*1/2=0.375.
  const r = kaplanMeier(
    [
      { t: 1 * H, died: true },
      { t: 1.5 * H, died: false },
      { t: 2 * H, died: true },
      { t: 3 * H, died: false },
    ],
    24 * H,
  );
  assert.equal(r.survival, 0.375);
  assert.equal(r.medianMs, 2 * H);
});

await test("censored pools don't count as deaths (young pools don't drag the number down)", () => {
  const all = [...Array(10)].map((_, i) => ({ t: (i + 1) * H, died: false }));
  assert.equal(kaplanMeier(all, 24 * H).survival, 1);
});

await test("liquidity bands", () => {
  assert.equal(bandFor(5_000), "under_10k");
  assert.equal(bandFor(20_000), "10k_50k");
  assert.equal(bandFor(100_000), "50k_250k");
  assert.equal(bandFor(1e6), "over_250k");
  assert.equal(bandFor(null), "unknown");
});

let now = Date.parse("2026-12-14T00:00:00Z");
const fill = (s: ReturnType<typeof createSurvival>, n: number, liq: number, prefix: string, dieShare: number) => {
  for (let i = 0; i < n; i++) {
    const id = `solana:${prefix}${i}`;
    const born = now - 48 * H;
    s.birth(id, born, liq);
    if (i < n * dieShare) s.death(id, born + 3 * H);
  }
};

await test("nothing is shown below the minimum sample", () => {
  const s = createSurvival({ now: () => now });
  fill(s, MIN_COHORT - 1, 20_000, "a", 0.5);
  assert.equal(s.estimate("solana:a0"), null);
});

await test("a full cohort gives survival at 24 h with its basis and sample size", () => {
  const s = createSurvival({ now: () => now });
  fill(s, 300, 20_000, "b", 0.7);
  const e = s.estimate("solana:b299")!;
  assert.equal(e.horizon_hours, 24);
  assert.equal(e.observed_survival_pct, 30);
  assert.equal(e.median_hours, 3);
  assert.equal(e.sample_size, 300);
  assert.deepEqual(e.basis, ["new Solana pools", "liquidity $10k–$50k at birth"]);
  assert.match(e.note, /not a prediction/);
});

await test("a small cohort falls back to all new pools", () => {
  const s = createSurvival({ now: () => now });
  fill(s, 250, 20_000, "c", 0.5);
  fill(s, 20, 500_000, "d", 0);
  const e = s.estimate("solana:d0")!;
  assert.equal(e.sample_size, 270);
  assert.deepEqual(e.basis, ["all new Solana pools we have seen"]);
});

await test("young cohorts use a shorter horizon instead of guessing 24 h", () => {
  const s = createSurvival({ now: () => now });
  for (let i = 0; i < 250; i++) s.birth(`solana:y${i}`, now - 8 * H, 20_000);
  assert.equal(s.estimate("solana:y0")!.horizon_hours, 6);
});

await test("a graduation is not a death; a collapse we never saw born is placed by its lifespan", () => {
  const s = createSurvival({ now: () => now });
  s.death("solana:ghost", now, 3600);
  assert.equal(s.stats().pools, 1);
  assert.equal(s.stats().dead, 1);
  s.death("solana:nobody", now, null);
  assert.equal(s.stats().pools, 1);
});

await test("seeds from recorder lines (births and collapses)", () => {
  const s = createSurvival({ now: () => now });
  s.ingestRecorded(JSON.stringify({ recorded_at: "2026-12-13T00:00:00Z", kind: "new_token", payload: { pool: "P1", type: "new_pool" } }));
  s.ingestRecorded(JSON.stringify({ kind: "detection", payload: { type: "collapse", building_id: "solana:P1", ts: "2026-12-13T05:00:00Z", tombstone: { collapsed_at: "2026-12-13T05:00:00Z", lived_seconds: 18000 } } }));
  s.ingestRecorded("not json");
  assert.deepEqual({ ...s.stats(), since: undefined }, { since: undefined, pools: 1, dead: 1, predictions: 0 });
});

await test("track record appears only after 100+ resolved predictions", () => {
  const s = createSurvival({ now: () => now });
  fill(s, 1000, 20_000, "t", 0.85); // 15% survive -> under 20%: checks on living pools log a prediction
  for (let i = 850; i < 1000; i++) s.estimate(`solana:t${i}`);
  for (let i = 0; i < 10; i++) s.estimate(`solana:t${i}`); // already dead: no prediction
  assert.equal(s.stats().predictions, 150);
  assert.equal(s.estimate("solana:t900")!.track_record, null);
  for (let i = 850; i < 910; i++) s.death(`solana:t${i}`, now + 2 * H);
  now += 25 * H;
  const tr = s.estimate("solana:t900")!.track_record!;
  assert.equal(tr.resolved, 150);
  assert.equal(tr.died_within_24h_pct, 40);
});

await test("persists and reloads", async () => {
  let saved: unknown = null;
  const s = createSurvival({ now: () => now, save: async (d) => void (saved = d) });
  s.birth("solana:Z", now, 1);
  await s.flush();
  const t = createSurvival({ now: () => now, load: async () => saved as never });
  await t.load();
  assert.equal(t.stats().pools, 1);
});

console.log(`\n${passed} survival tests passed`);
