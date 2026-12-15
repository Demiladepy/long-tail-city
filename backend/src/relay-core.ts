// Relay logic: decides what to watch, polls CoinGecko, feeds the detector, records events.
// No sockets and no files in here: everything outside comes in through `deps`, so it can be
// tested offline. The real wiring (WebSocket, recorder, env) lives in relay.ts.
import { Detector, type Detection, type PoolSample } from "./detector.js";
import { liquidityEventToRemove, poolToSample, type NewTokenEvent, type RawEvent, type RawPool } from "./adapter.js";

export type Deps = {
  cg: <T>(path: string) => Promise<T>;
  record: (kind: string, payload: unknown) => Promise<void> | void;
  now: () => number;
  log: (msg: string) => void;
  callsThisHour: () => number;
  /** Optional: every raw pool the relay fetches, with why it is watched. The live city snapshot uses it. */
  onPool?: (pool: RawPool, source: string) => void;
};

export type RelayConfig = {
  maxPools: number; // how many pools we poll at once
  hourlyCallBudget: number; // kill-switch: skip polling when reached
  suspectDropPct: number; // only ask for liquidity events after a drop this big (saves credits)
  eventsMinGapMs: number; // per-pool minimum gap between liquidity-event lookups
  sampleRecordMinMs: number; // record an unchanged sample at most this often
  sampleRecordMinChangePct: number; // ...or when the reserve moved this much
};

const DEFAULTS: RelayConfig = {
  maxPools: 150,
  hourlyCallBudget: 1500,
  suspectDropPct: 30,
  eventsMinGapMs: 60_000,
  sampleRecordMinMs: 300_000,
  sampleRecordMinChangePct: 2,
};

const WINDOW_MS = 15 * 60_000;

type Watched = {
  source: string;
  done: boolean;
  noEvents: boolean; // liquidity events not supported for this pool's DEX
  lastEventsFetch: number;
  recent: { ts: number; r: number }[];
  lastRecTs: number;
  lastRecReserve: number;
};

export function createRelayCore(deps: Deps, cfg: Partial<RelayConfig> = {}) {
  const c = { ...DEFAULTS, ...cfg };
  const detector = new Detector();
  const watch = new Map<string, Watched>();
  const retired = new Set<string>();
  const seenEvents = new Set<string>();
  const detections: Detection[] = [];
  const counts = { graduate: 0, crack: 0, collapse: 0, samples: 0, removeEvents: 0, newToken: 0, pollErrors: 0 };
  let fullLogged = false;

  function addPool(pool: string | null | undefined, source: string): boolean {
    if (!pool || watch.has(pool) || retired.has(pool)) return false;
    if (watch.size >= c.maxPools) {
      for (const [id, w] of watch) {
        if (w.done) {
          watch.delete(id);
          retired.add(id);
        }
      }
    }
    if (watch.size >= c.maxPools) {
      if (!fullLogged) deps.log(`watchlist full (${c.maxPools}); new pools are skipped until some collapse`);
      fullLogged = true;
      return false;
    }
    watch.set(pool, {
      source,
      done: false,
      noEvents: false,
      lastEventsFetch: 0,
      recent: [],
      lastRecTs: 0,
      lastRecReserve: 0,
    });
    return true;
  }

  // A collapse can be confirmed by the reserve floor before we saw the remove event. Ask
  // CoinGecko once for the pool's latest remove so the gravestone carries its transaction.
  async function attachCollapseTx(d: Extract<Detection, { type: "collapse" }>) {
    if (d.tombstone.tx) return;
    const poolIds = [...watch.keys()].filter(
      (id) => `solana:${id}` === d.building_id || (detector.status(id) === "collapsed" && !watch.get(id)!.done),
    );
    for (const poolId of poolIds.slice(0, 2)) {
      const w = watch.get(poolId);
      if (w?.noEvents) continue;
      try {
        const r = await deps.cg<{ data?: RawEvent[] }>(
          `/onchain/networks/solana/pools/${poolId}/liquidity_events?kind=remove&per_page=10`,
        );
        const removes = (r.data ?? [])
          .map((e) => liquidityEventToRemove(poolId, e))
          .filter((e): e is NonNullable<typeof e> => e !== null)
          .sort((a, b) => b.ts - a.ts);
        if (removes[0]) {
          d.tombstone.tx = removes[0].tx;
          d.tombstone.remover = removes[0].remover;
          return;
        }
      } catch (err) {
        deps.log(`collapse tx lookup failed for ${poolId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function handleDetection(d: Detection) {
    if (d.type === "collapse") await attachCollapseTx(d);
    counts[d.type]++;
    detections.push(d);
    if (detections.length > 200) detections.shift();
    await deps.record("detection", d);
    deps.log(`${d.type} ${d.building_id}`);
    if (d.type === "graduate") {
      const old = watch.get(d.from_pool);
      if (old) old.done = true; // the launchpad pool is retired
      addPool(d.to_pool, "graduation");
    }
    if (d.type === "collapse") {
      for (const [id, w] of watch) if (detector.status(id) === "collapsed") w.done = true;
    }
  }

  function suspectDrop(w: Watched, current: number) {
    const high = w.recent.reduce((m, x) => Math.max(m, x.r), 0);
    return high > 0 && ((high - current) / high) * 100 >= c.suspectDropPct;
  }

  async function maybeRecordSample(poolId: string, w: Watched, s: PoolSample) {
    const moved =
      w.lastRecReserve > 0 ? (Math.abs(s.reserveUsd - w.lastRecReserve) / w.lastRecReserve) * 100 : 100;
    if (w.lastRecTs === 0 || moved >= c.sampleRecordMinChangePct || s.ts - w.lastRecTs >= c.sampleRecordMinMs) {
      w.lastRecTs = s.ts;
      w.lastRecReserve = s.reserveUsd;
      await deps.record("sample", { pool: poolId, reserve_usd: s.reserveUsd, ts: s.ts, bonding_curve: s.bondingCurve ?? null });
    }
  }

  async function ingest(s: PoolSample) {
    counts.samples++;
    const w = watch.get(s.poolId);
    const out = detector.onSample(s);
    if (w) {
      w.recent.push({ ts: s.ts, r: s.reserveUsd });
      w.recent = w.recent.filter((x) => x.ts >= s.ts - WINDOW_MS);
      await maybeRecordSample(s.poolId, w, s);
    }
    for (const d of out) await handleDetection(d);
    if (w && !w.done && suspectDrop(w, s.reserveUsd)) await checkRemoveEvents(s.poolId);
  }

  async function checkRemoveEvents(poolId: string) {
    const w = watch.get(poolId);
    if (!w || w.noEvents) return;
    const now = deps.now();
    if (now - w.lastEventsFetch < c.eventsMinGapMs) return;
    w.lastEventsFetch = now;
    try {
      const r = await deps.cg<{ data?: RawEvent[] }>(
        `/onchain/networks/solana/pools/${poolId}/liquidity_events?kind=remove&per_page=10`,
      );
      for (const e of r.data ?? []) {
        const key = e.id ?? e.attributes?.tx_hash;
        if (!key || seenEvents.has(key)) continue;
        seenEvents.add(key);
        const ev = liquidityEventToRemove(poolId, e);
        if (!ev) continue;
        counts.removeEvents++;
        await deps.record("remove_event", ev);
        for (const d of detector.onRemoveEvent(ev)) await handleDetection(d);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("CoinGecko 400")) {
        // Liquidity events only exist for some DEXes. Stop asking about this pool.
        w.noEvents = true;
        deps.log(`no liquidity events for ${poolId}; cracks cannot be confirmed there`);
      } else {
        counts.pollErrors++;
        deps.log(`liquidity events failed for ${poolId}: ${msg}`);
      }
    }
  }

  async function tick() {
    if (deps.callsThisHour() >= c.hourlyCallBudget) {
      deps.log("hourly call budget reached, skipping this poll");
      return;
    }
    const active = [...watch.entries()].filter(([, w]) => !w.done).map(([id]) => id);
    for (let i = 0; i < active.length; i += 50) {
      const chunk = active.slice(i, i + 50);
      try {
        const res = await deps.cg<{ data?: RawPool[] }>(`/onchain/networks/solana/pools/multi/${chunk.join(",")}`);
        const now = deps.now();
        for (const p of res.data ?? []) {
          const s = poolToSample(p, now);
          if (s) {
            deps.onPool?.(p, watch.get(s.poolId)?.source ?? "relay");
            await ingest(s);
          }
        }
      } catch (err) {
        counts.pollErrors++;
        deps.log(`poll failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Seed with the newest pools so we have long-tail pools from the start.
  // The path /onchain/networks/{network}/new_pools is from memory: VERIFY it.
  async function seedNewPools(pages: number) {
    for (let page = 1; page <= pages; page++) {
      try {
        const res = await deps.cg<{ data?: RawPool[] }>(`/onchain/networks/solana/new_pools?page=${page}`);
        const now = deps.now();
        for (const p of res.data ?? []) {
          const s = poolToSample(p, now);
          if (!s) continue;
          if (addPool(s.poolId, "new_pools")) {
            deps.onPool?.(p, "new_pools");
            await ingest(s);
          }
        }
      } catch (err) {
        counts.pollErrors++;
        deps.log(`seeding new pools failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function onNewToken(ev: NewTokenEvent) {
    counts.newToken++;
    await deps.record("new_token", ev);
    if (ev.type === "launchpad_graduated") {
      addPool(ev.fromPool, "graduated_from"); // lets us read the migration pointer
      addPool(ev.pool, "graduated_to");
    } else {
      addPool(ev.pool, ev.type);
    }
  }

  function stats() {
    const entries = [...watch.values()];
    return {
      watching: watch.size,
      active: entries.filter((w) => !w.done).length,
      retired: retired.size,
      poolsWithoutRemoveEvents: entries.filter((w) => w.noEvents).length,
      callsThisHour: deps.callsThisHour(),
      hourlyCallBudget: c.hourlyCallBudget,
      counts,
      recentDetections: detections.slice(-20),
    };
  }

  return { tick, seedNewPools, onNewToken, addPool, stats, detector };
}
