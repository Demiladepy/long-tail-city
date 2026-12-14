// Survival store: every birth (new pool) and death (collapse) we see ourselves, and
// life expectancy from it. A statistic about similar pools, never a prediction about
// one token: always with its basis and sample size (plan §6).
//
// Method: Kaplan–Meier. Pools still alive count as censored at their current age, so
// young pools don't make the numbers look better or worse than they are. A graduation
// is not a death. Cohort = liquidity band at birth; below MIN_COHORT pools we fall back
// to all new pools, and below that we show nothing.

export type Band = "under_10k" | "10k_50k" | "50k_250k" | "over_250k" | "unknown";

export const MIN_COHORT = 200; // plan: until a cohort has 200+ pools, show the wider cohort
export const MIN_REACHED = 30; // pools followed past the horizon (died after it, or alive at it)
export const TRACK_RECORD_MIN = 100; // plan: track record only once 100+ predictions resolved
export const HORIZONS_H = [24, 6, 1];
const LOW_PCT = 20;

export const BAND_LABEL: Record<Band, string> = {
  under_10k: "liquidity under $10k at birth",
  "10k_50k": "liquidity $10k–$50k at birth",
  "50k_250k": "liquidity $50k–$250k at birth",
  over_250k: "liquidity over $250k at birth",
  unknown: "liquidity at birth unknown",
};

export function bandFor(liquidityUsd: number | null | undefined): Band {
  if (liquidityUsd == null || !Number.isFinite(liquidityUsd)) return "unknown";
  if (liquidityUsd < 10_000) return "under_10k";
  if (liquidityUsd < 50_000) return "10k_50k";
  if (liquidityUsd < 250_000) return "50k_250k";
  return "over_250k";
}

interface PoolLife {
  born: number;
  band: Band;
  died: number | null;
}

interface Prediction {
  at: number;
  pct: number;
}

export interface SurvivalData {
  version: 1;
  since: string;
  pools: Record<string, PoolLife>;
  predictions: Record<string, Prediction>;
}

export interface LifeExpectancy {
  horizon_hours: number;
  observed_survival_pct: number;
  median_hours: number | null;
  sample_size: number;
  since: string;
  basis: string[];
  note: string;
  track_record: { below_pct: number; died_within_24h_pct: number; resolved: number } | null;
}

export interface SurvivalDeps {
  now: () => number;
  load?: () => Promise<SurvivalData | null>;
  save?: (d: SurvivalData) => Promise<void>;
  log?: (msg: string) => void;
}

/** Kaplan–Meier survival at `horizonMs`, and the median lifetime, over (duration, died) pairs. */
export function kaplanMeier(lives: { t: number; died: boolean }[], horizonMs: number) {
  const sorted = [...lives].sort((a, b) => a.t - b.t);
  let atRisk = sorted.length;
  let s = 1;
  let atHorizon = 1;
  let median: number | null = null;
  let i = 0;
  while (i < sorted.length) {
    const t = sorted[i].t;
    let deaths = 0;
    let leaving = 0;
    while (i < sorted.length && sorted[i].t === t) {
      if (sorted[i].died) deaths++;
      leaving++;
      i++;
    }
    if (deaths > 0 && atRisk > 0) {
      s *= 1 - deaths / atRisk;
      if (t <= horizonMs) atHorizon = s;
      if (median == null && s <= 0.5) median = t;
    }
    atRisk -= leaving;
  }
  return { survival: atHorizon, medianMs: median };
}

export function createSurvival(deps: SurvivalDeps) {
  const log = deps.log ?? (() => {});
  let data: SurvivalData = { version: 1, since: new Date(deps.now()).toISOString(), pools: {}, predictions: {} };
  let dirty = false;

  const lifeOf = (p: PoolLife, now: number) => ({ t: (p.died ?? now) - p.born, died: p.died != null });

  function cohort(band: Band | null) {
    return Object.values(data.pools).filter((p) => band == null || p.band === band);
  }

  function estimateFor(pools: PoolLife[], now: number) {
    for (const h of HORIZONS_H) {
      const ms = h * 3_600_000;
      // Enough pools must have been followed for the whole horizon, or have died.
      const followed = pools.filter((p) => p.died != null || now - p.born >= ms).length;
      if (followed < MIN_REACHED) continue;
      const km = kaplanMeier(pools.map((p) => lifeOf(p, now)), ms);
      return { horizon: h, pct: km.survival * 100, medianMs: km.medianMs };
    }
    return null;
  }

  function trackRecord(now: number) {
    const day = 24 * 3_600_000;
    let resolved = 0;
    let died = 0;
    for (const [id, pr] of Object.entries(data.predictions)) {
      const p = data.pools[id];
      if (!p) continue;
      const diedInDay = p.died != null && p.died >= pr.at && p.died - pr.at <= day;
      if (diedInDay || now - pr.at >= day) {
        resolved++;
        if (diedInDay) died++;
      }
    }
    if (resolved < TRACK_RECORD_MIN) return null;
    return { below_pct: LOW_PCT, died_within_24h_pct: Math.round((died / resolved) * 1000) / 10, resolved };
  }

  return {
    /** A pool was born (seen as new). Ignored if we already know it. */
    birth(id: string, bornMs: number, liquidityUsd: number | null) {
      if (!Number.isFinite(bornMs) || data.pools[id]) return;
      data.pools[id] = { born: bornMs, band: bandFor(liquidityUsd), died: null };
      dirty = true;
    },
    /** A pool collapsed. If we never saw it born, its tombstone's lifespan tells us when. */
    death(id: string, diedMs: number, livedSeconds?: number | null) {
      const p = data.pools[id];
      if (p) {
        if (p.died == null) {
          p.died = Math.max(p.born, diedMs);
          dirty = true;
        }
        return;
      }
      if (livedSeconds != null && Number.isFinite(livedSeconds) && livedSeconds >= 0) {
        data.pools[id] = { born: diedMs - livedSeconds * 1000, band: "unknown", died: diedMs };
        dirty = true;
      }
    },

    /** Life expectancy for a building, or null when there is not enough data to be honest. */
    estimate(id: string): LifeExpectancy | null {
      const now = deps.now();
      const band = data.pools[id]?.band ?? null;
      const tries: { pools: PoolLife[]; basis: string[] }[] = [];
      if (band && band !== "unknown") tries.push({ pools: cohort(band), basis: ["new Solana pools", BAND_LABEL[band]] });
      tries.push({ pools: cohort(null), basis: ["all new Solana pools we have seen"] });
      for (const t of tries) {
        if (t.pools.length < MIN_COHORT) continue;
        const e = estimateFor(t.pools, now);
        if (!e) continue;
        const pct = Math.round(e.pct * 10) / 10;
        // Log the prediction (for the track record) only for a pool that is alive now.
        if (pct < LOW_PCT && data.pools[id] && data.pools[id].died == null && !data.predictions[id]) {
          data.predictions[id] = { at: now, pct };
          dirty = true;
        }
        return {
          horizon_hours: e.horizon,
          observed_survival_pct: pct,
          median_hours: e.medianMs == null ? null : Math.round((e.medianMs / 3_600_000) * 10) / 10,
          sample_size: t.pools.length,
          since: data.since,
          basis: t.basis,
          note: "Pools still alive count as censored (Kaplan–Meier). A statistic about similar pools, not a prediction about this one.",
          track_record: trackRecord(now),
        };
      }
      return null;
    },

    async load() {
      const d = await deps.load?.().catch((e) => {
        log(`survival load failed: ${e}`);
        return null;
      });
      if (d?.version === 1) data = d;
    },
    async flush() {
      if (!dirty || !deps.save) return;
      dirty = false;
      await deps.save(data).catch((e) => {
        dirty = true;
        log(`survival save failed: ${e}`);
      });
    },
    /** Seed from recorder files (events-*.jsonl lines), e.g. data captured before the server ran. */
    ingestRecorded(line: string) {
      let row: { recorded_at?: string; kind?: string; payload?: Record<string, any> };
      try {
        row = JSON.parse(line);
      } catch {
        return;
      }
      const p = row.payload ?? {};
      if (row.kind === "new_token" && typeof p.pool === "string") {
        const at = Date.parse(p.ts ?? row.recorded_at ?? "");
        this.birth(`solana:${p.pool}`, at, null);
      } else if (row.kind === "detection" && p.type === "collapse") {
        const t = p.tombstone ?? {};
        this.death(String(p.building_id), Date.parse(t.collapsed_at ?? p.ts ?? row.recorded_at ?? ""), t.lived_seconds);
      }
    },
    stats() {
      const pools = Object.values(data.pools);
      return { since: data.since, pools: pools.length, dead: pools.filter((p) => p.died != null).length, predictions: Object.keys(data.predictions).length };
    },
  };
}

export type Survival = ReturnType<typeof createSurvival>;
