// Crack, collapse and graduation detector. Pure logic: no network, no files, no key.
// Rules come from the team plan and the approved 9 Dec proposal:
//   Crack:      reserve falls >= 50% within 15 min AND a remove event confirms it.
//   Collapse:   reserve < $1,000, OR >= 90% removed in a single event.
//   Graduation: a launchpad token moves to a new pool. The building moves up a level;
//               it is never cracked or collapsed because of it.
// A building is keyed by the FIRST pool we saw (stable id); it can move to new pools.
//
// Field names from CoinGecko (migrated pool pointer, bonding-curve flag) are NOT verified.
// This file uses our own normalized names. The CoinGecko adapter maps raw fields to them.

export type PoolSample = {
  poolId: string;
  tokenMint: string;
  ts: number; // ms since epoch
  reserveUsd: number;
  poolCreatedAt?: number; // ms; used for tombstone lifespan
  bondingCurve?: boolean; // true while the token is still on a launchpad curve (VERIFY source)
  migratedToPool?: string; // destination pool after graduation (VERIFY source)
};

export type RemoveEvent = {
  poolId: string;
  ts: number; // ms
  tx: string;
  remover: string;
  amountUsd?: number; // needed for the "90% in one event" collapse rule
};

export type CrackEvent = {
  type: "crack";
  building_id: string;
  liquidity_change_pct: number; // negative, e.g. -62
  window_min: number;
  tx: string;
  remover: string;
  ts: string;
};

export type CollapseEvent = {
  type: "collapse";
  building_id: string;
  tombstone: {
    id: string;
    lived_seconds: number | null;
    peak_liquidity_usd: number;
    collapsed_at: string;
    tx: string | null;
    remover: string | null;
  };
  ts: string;
};

export type GraduateEvent = {
  type: "graduate";
  building_id: string;
  from_pool: string;
  to_pool: string;
  source: "pointer" | "inferred"; // pointer = CoinGecko told us; inferred = new pool, same token
  ts: string;
};

export type Detection = CrackEvent | CollapseEvent | GraduateEvent;

export type DetectorConfig = {
  crackDropPct: number;
  crackWindowMs: number;
  collapseFloorUsd: number;
  collapseSingleEventPct: number;
  migrationFilter: boolean;
  migrationGainShare: number; // other pools must regain this share of the dropped USD
  minPeakUsd: number; // a pool that never reached this is dust: never cracked or collapsed
};

export const DEFAULT_CONFIG: DetectorConfig = {
  crackDropPct: 50,
  crackWindowMs: 15 * 60_000,
  collapseFloorUsd: 1000,
  collapseSingleEventPct: 90,
  migrationFilter: true,
  migrationGainShare: 0.5,
  minPeakUsd: 5000,
};

type BuildingState = {
  key: string; // first pool id; the stable building id
  currentPool: string;
  retiredPools: Set<string>;
  tokenMint: string;
  samples: { ts: number; reserveUsd: number }[];
  removes: RemoveEvent[];
  peakUsd: number;
  createdAt: number | null;
  firstSeenAt: number;
  status: "scaffolding" | "alive" | "cracking" | "collapsed";
  lastTx: string | null;
  lastRemover: string | null;
};

const iso = (ms: number) => new Date(ms).toISOString();

export class Detector {
  private buildings = new Map<string, BuildingState>();
  private poolToBuilding = new Map<string, string>();
  private byMint = new Map<string, Set<string>>(); // mint -> building keys
  private cfg: DetectorConfig;

  constructor(cfg: Partial<DetectorConfig> = {}) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
  }

  // Status of the building a pool belongs to (current or retired pool).
  status(poolId: string) {
    const key = this.poolToBuilding.get(poolId);
    return key ? this.buildings.get(key)!.status : null;
  }

  // Stable building id ("solana:<first pool>") for a current or retired pool, or null if unknown.
  buildingId(poolId: string) {
    const key = this.poolToBuilding.get(poolId);
    return key ? `solana:${key}` : null;
  }

  onSample(s: PoolSample): Detection[] {
    const out: Detection[] = [];
    let key = this.poolToBuilding.get(s.poolId);

    if (!key) {
      // A new pool for a token that is still on a launchpad curve means it graduated,
      // even if the pointer has not shown up yet.
      const curveKey = [...(this.byMint.get(s.tokenMint) ?? [])].find(
        (k) => this.buildings.get(k)!.status === "scaffolding",
      );
      if (curveKey) {
        const b = this.buildings.get(curveKey)!;
        out.push(this.graduate(b, s.poolId, s.ts, "inferred"));
        key = curveKey;
      } else {
        key = this.createBuilding(s);
      }
    }

    const b = this.buildings.get(key)!;
    // Samples from a pool we already moved away from are stale: ignore them.
    if (b.retiredPools.has(s.poolId)) return out;
    if (s.poolCreatedAt && b.createdAt === null) b.createdAt = s.poolCreatedAt;

    // Pointer from CoinGecko: the token graduated to another pool.
    if (s.migratedToPool && s.migratedToPool !== b.currentPool && b.status !== "collapsed") {
      out.push(this.graduate(b, s.migratedToPool, s.ts, "pointer"));
      return out; // this sample describes the old pool, so do not evaluate it
    }

    // A pool first seen without launchpad info can turn out to be a curve pool. Once it says so,
    // stop judging it: its reserve is about to fall to zero when it graduates.
    if (b.status === "alive" && s.bondingCurve === true) b.status = "scaffolding";
    if (b.status === "scaffolding" && s.bondingCurve === false) b.status = "alive";

    b.samples.push({ ts: s.ts, reserveUsd: s.reserveUsd });
    b.peakUsd = Math.max(b.peakUsd, s.reserveUsd);
    this.prune(b, s.ts);
    return [...out, ...this.evaluate(b, s.ts)];
  }

  onRemoveEvent(e: RemoveEvent): Detection[] {
    const key = this.poolToBuilding.get(e.poolId);
    if (!key) return []; // never seen this pool, so no baseline
    const b = this.buildings.get(key)!;
    if (b.retiredPools.has(e.poolId)) return []; // the launchpad pulling its curve at graduation
    if (b.status === "scaffolding") return []; // a bonding curve has no liquidity providers to pull
    b.removes.push(e);
    b.lastTx = e.tx;
    b.lastRemover = e.remover;

    // Collapse rule 2: >= 90% removed in one event.
    if (e.amountUsd !== undefined && b.status !== "collapsed" && b.peakUsd >= this.cfg.minPeakUsd) {
      if (this.removedSharePct(b, e) >= this.cfg.collapseSingleEventPct) {
        return [this.collapse(b, e.ts)];
      }
    }
    this.prune(b, e.ts);
    return this.evaluate(b, e.ts);
  }

  private createBuilding(s: PoolSample): string {
    const key = s.poolId;
    this.buildings.set(key, {
      key,
      currentPool: s.poolId,
      retiredPools: new Set(),
      tokenMint: s.tokenMint,
      samples: [],
      removes: [],
      peakUsd: 0,
      createdAt: s.poolCreatedAt ?? null,
      firstSeenAt: s.ts,
      status: s.bondingCurve ? "scaffolding" : "alive",
      lastTx: null,
      lastRemover: null,
    });
    this.poolToBuilding.set(s.poolId, key);
    if (!this.byMint.has(s.tokenMint)) this.byMint.set(s.tokenMint, new Set());
    this.byMint.get(s.tokenMint)!.add(key);
    return key;
  }

  private graduate(b: BuildingState, toPool: string, now: number, source: "pointer" | "inferred"): GraduateEvent {
    const from = b.currentPool;
    b.retiredPools.add(from);
    b.currentPool = toPool;
    b.status = "alive";
    this.poolToBuilding.set(toPool, b.key);
    // Reserves in the new pool are on a different scale. Reset the window so the
    // switch can never look like a drop. Peak seen is kept.
    b.samples = [];
    b.removes = [];
    return {
      type: "graduate",
      building_id: `solana:${b.key}`,
      from_pool: from,
      to_pool: toPool,
      source,
      ts: iso(now),
    };
  }

  private evaluate(b: BuildingState, now: number): Detection[] {
    // A token still on a bonding curve is never cracked or collapsed (OPEN assumption).
    if (b.status === "collapsed" || b.status === "scaffolding" || b.samples.length === 0) return [];
    // Dust: a pool that never held real liquidity cannot "lose" it.
    if (b.peakUsd < this.cfg.minPeakUsd) return [];
    const out: Detection[] = [];
    const current = b.samples[b.samples.length - 1].reserveUsd;

    // Crack: big drop in the window, confirmed by a remove event in the window.
    if (b.status === "alive") {
      const windowStart = now - this.cfg.crackWindowMs;
      const inWindow = b.samples.filter((x) => x.ts >= windowStart);
      const high = inWindow.reduce((a, c) => (c.reserveUsd > a.reserveUsd ? c : a), inWindow[0]);
      if (high && high.reserveUsd > 0) {
        const changePct = ((current - high.reserveUsd) / high.reserveUsd) * 100;
        const confirmed = b.removes.filter((r) => r.ts >= windowStart && r.ts <= now);
        if (changePct <= -this.cfg.crackDropPct && confirmed.length > 0) {
          const dropped = high.reserveUsd - current;
          if (!(this.cfg.migrationFilter && this.looksLikeMigration(b, windowStart, now, dropped))) {
            const r = confirmed[confirmed.length - 1];
            b.status = "cracking";
            out.push({
              type: "crack",
              building_id: `solana:${b.key}`,
              liquidity_change_pct: Math.round(changePct),
              window_min: Math.max(1, Math.round((now - high.ts) / 60_000)),
              tx: r.tx,
              remover: r.remover,
              ts: iso(now),
            });
          }
        }
      }
    }

    // Collapse rule 1: reserve under the floor.
    if (current < this.cfg.collapseFloorUsd) out.push(this.collapse(b, now));
    return out;
  }

  // Fallback when no graduation pointer exists: liquidity for the same token appeared
  // in another building during the window.
  private looksLikeMigration(b: BuildingState, windowStart: number, now: number, droppedUsd: number) {
    const siblings = this.byMint.get(b.tokenMint);
    if (!siblings || siblings.size < 2) return false;
    let gained = 0;
    for (const k of siblings) {
      if (k === b.key) continue;
      const o = this.buildings.get(k)!;
      const inWindow = o.samples.filter((x) => x.ts >= windowStart && x.ts <= now);
      if (inWindow.length === 0) continue;
      gained += Math.max(0, inWindow[inWindow.length - 1].reserveUsd - inWindow[0].reserveUsd);
    }
    return gained >= droppedUsd * this.cfg.migrationGainShare;
  }

  private collapse(b: BuildingState, now: number): CollapseEvent {
    b.status = "collapsed";
    const created = b.createdAt ?? b.firstSeenAt;
    return {
      type: "collapse",
      building_id: `solana:${b.key}`,
      tombstone: {
        id: `solana:${b.key}`,
        // If we did not see the pool's creation, lifespan is only "since we started watching".
        lived_seconds: Math.round((now - created) / 1000),
        peak_liquidity_usd: b.peakUsd,
        collapsed_at: iso(now),
        tx: b.lastTx,
        remover: b.lastRemover,
      },
      ts: iso(now),
    };
  }

  // Share of the pool removed by one event, measured against the highest reserve we
  // have recently seen. If the amount is larger than anything we observed, the data
  // does not line up (stale or missing samples), so we do not call it a collapse here.
  // The "reserve under $1,000" rule still catches a real collapse on the next sample.
  private removedSharePct(b: BuildingState, e: RemoveEvent) {
    if (e.amountUsd === undefined) return 0;
    let before = 0;
    for (const x of b.samples) {
      if (x.ts > e.ts) break;
      before = Math.max(before, x.reserveUsd);
    }
    if (before <= 0 || e.amountUsd > before * 1.05) return 0;
    return (e.amountUsd / before) * 100;
  }

  private prune(b: BuildingState, now: number) {
    const cutoff = now - this.cfg.crackWindowMs * 2;
    b.samples = b.samples.filter((x) => x.ts >= cutoff);
    b.removes = b.removes.filter((x) => x.ts >= cutoff);
  }
}
