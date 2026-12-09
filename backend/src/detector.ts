// Crack and collapse detector. Pure logic: no network, no files, no CoinGecko key.
// Rules come from the team plan:
//   Crack:    reserve falls >= 50% within 15 min AND a remove event confirms it.
//   Collapse: reserve < $1,000, OR >= 90% removed in a single event.
// Migration filter (OPEN, needs team sign-off): if the same token gained liquidity
// in another pool in the same window, treat the drop as a migration, not a crack.

export type PoolSample = {
  poolId: string;
  tokenMint: string;
  ts: number; // ms since epoch
  reserveUsd: number;
  poolCreatedAt?: number; // ms; used for tombstone lifespan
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

export type Detection = CrackEvent | CollapseEvent;

export type DetectorConfig = {
  crackDropPct: number;
  crackWindowMs: number;
  collapseFloorUsd: number;
  collapseSingleEventPct: number;
  migrationFilter: boolean;
  migrationGainShare: number; // other pools must regain this share of the dropped USD
};

export const DEFAULT_CONFIG: DetectorConfig = {
  crackDropPct: 50,
  crackWindowMs: 15 * 60_000,
  collapseFloorUsd: 1000,
  collapseSingleEventPct: 90,
  migrationFilter: true,
  migrationGainShare: 0.5,
};

type PoolState = {
  poolId: string;
  tokenMint: string;
  samples: { ts: number; reserveUsd: number }[];
  removes: RemoveEvent[];
  peakUsd: number;
  createdAt: number | null;
  firstSeenAt: number;
  status: "alive" | "cracking" | "collapsed";
  lastTx: string | null;
  lastRemover: string | null;
};

const iso = (ms: number) => new Date(ms).toISOString();

export class Detector {
  private pools = new Map<string, PoolState>();
  private byMint = new Map<string, Set<string>>();
  private cfg: DetectorConfig;

  constructor(cfg: Partial<DetectorConfig> = {}) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
  }

  status(poolId: string) {
    return this.pools.get(poolId)?.status ?? null;
  }

  onSample(s: PoolSample): Detection[] {
    let p = this.pools.get(s.poolId);
    if (!p) {
      p = {
        poolId: s.poolId,
        tokenMint: s.tokenMint,
        samples: [],
        removes: [],
        peakUsd: 0,
        createdAt: s.poolCreatedAt ?? null,
        firstSeenAt: s.ts,
        status: "alive",
        lastTx: null,
        lastRemover: null,
      };
      this.pools.set(s.poolId, p);
      if (!this.byMint.has(s.tokenMint)) this.byMint.set(s.tokenMint, new Set());
      this.byMint.get(s.tokenMint)!.add(s.poolId);
    }
    if (s.poolCreatedAt && p.createdAt === null) p.createdAt = s.poolCreatedAt;
    p.samples.push({ ts: s.ts, reserveUsd: s.reserveUsd });
    p.peakUsd = Math.max(p.peakUsd, s.reserveUsd);
    this.prune(p, s.ts);
    return this.evaluate(p, s.ts);
  }

  onRemoveEvent(e: RemoveEvent): Detection[] {
    const p = this.pools.get(e.poolId);
    if (!p) return []; // we have never seen this pool, so we have no baseline
    p.removes.push(e);
    p.lastTx = e.tx;
    p.lastRemover = e.remover;
    const out: Detection[] = [];

    // Collapse rule 2: >= 90% removed in one event.
    if (e.amountUsd !== undefined && p.status !== "collapsed") {
      if (this.removedSharePct(p, e) >= this.cfg.collapseSingleEventPct) {
        out.push(this.collapse(p, e.ts));
        return out;
      }
    }
    this.prune(p, e.ts);
    return [...out, ...this.evaluate(p, e.ts)];
  }

  private evaluate(p: PoolState, now: number): Detection[] {
    if (p.status === "collapsed" || p.samples.length === 0) return [];
    const out: Detection[] = [];
    const current = p.samples[p.samples.length - 1].reserveUsd;

    // Crack: big drop in the window, confirmed by a remove event in the window.
    if (p.status === "alive") {
      const windowStart = now - this.cfg.crackWindowMs;
      const inWindow = p.samples.filter((x) => x.ts >= windowStart);
      const high = inWindow.reduce((a, b) => (b.reserveUsd > a.reserveUsd ? b : a), inWindow[0]);
      if (high && high.reserveUsd > 0) {
        const changePct = ((current - high.reserveUsd) / high.reserveUsd) * 100;
        const confirmed = p.removes.filter((r) => r.ts >= windowStart && r.ts <= now);
        if (changePct <= -this.cfg.crackDropPct && confirmed.length > 0) {
          const dropped = high.reserveUsd - current;
          if (!(this.cfg.migrationFilter && this.looksLikeMigration(p, windowStart, now, dropped))) {
            const r = confirmed[confirmed.length - 1];
            p.status = "cracking";
            out.push({
              type: "crack",
              building_id: `solana:${p.poolId}`,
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
    if (current < this.cfg.collapseFloorUsd) out.push(this.collapse(p, now));
    return out;
  }

  private looksLikeMigration(p: PoolState, windowStart: number, now: number, droppedUsd: number) {
    const siblings = this.byMint.get(p.tokenMint);
    if (!siblings || siblings.size < 2) return false;
    let gained = 0;
    for (const id of siblings) {
      if (id === p.poolId) continue;
      const o = this.pools.get(id)!;
      const inWindow = o.samples.filter((x) => x.ts >= windowStart && x.ts <= now);
      if (inWindow.length === 0) continue;
      gained += Math.max(0, inWindow[inWindow.length - 1].reserveUsd - inWindow[0].reserveUsd);
    }
    return gained >= droppedUsd * this.cfg.migrationGainShare;
  }

  private collapse(p: PoolState, now: number): CollapseEvent {
    p.status = "collapsed";
    const created = p.createdAt ?? p.firstSeenAt;
    return {
      type: "collapse",
      building_id: `solana:${p.poolId}`,
      tombstone: {
        id: `solana:${p.poolId}`,
        // If we did not see the pool's creation, lifespan is only "since we started watching".
        lived_seconds: Math.round((now - created) / 1000),
        peak_liquidity_usd: p.peakUsd,
        collapsed_at: iso(now),
        tx: p.lastTx,
        remover: p.lastRemover,
      },
      ts: iso(now),
    };
  }

  // Share of the pool removed by one event, measured against the highest reserve we
  // have recently seen. If the amount is larger than anything we observed, the data
  // does not line up (stale or missing samples), so we do not call it a collapse here.
  // The "reserve under $1,000" rule still catches a real collapse on the next sample.
  private removedSharePct(p: PoolState, e: RemoveEvent) {
    if (e.amountUsd === undefined) return 0;
    let before = 0;
    for (const x of p.samples) {
      if (x.ts > e.ts) break;
      before = Math.max(before, x.reserveUsd);
    }
    if (before <= 0 || e.amountUsd > before * 1.05) return 0;
    return (e.amountUsd / before) * 100;
  }

  private prune(p: PoolState, now: number) {
    const cutoff = now - this.cfg.crackWindowMs * 2;
    p.samples = p.samples.filter((x) => x.ts >= cutoff);
    p.removes = p.removes.filter((x) => x.ts >= cutoff);
  }
}
