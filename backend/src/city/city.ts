// The live city: builds GET /v1/city/snapshot from real CoinGecko data.
//   Downtown     megafilter: Solana pools by liquidity          (refresh every 15 min)
//   Stock dist.  megafilter quote_token_preset=rwa_stock + token prices for the stocks' own 24h change
//   New Town     pools the relay already polls (new pools, launchpads, graduations)
//   Graveyard    tombstones from real collapse detections, kept on disk
// Downtown and stock pools get fresh numbers every 2 min with one multi-pool call per 50 pools.
// No network or files in here: everything comes through deps, so it is tested offline.
import { poolToSample, type RawPool } from "../adapter.js";
import type { Detection } from "../detector.js";
import { MAX_LIQUIDITY_USD, emptyTally, rejectReason } from "./sanity.js";

export const ATTRIBUTION = "Powered by CoinGecko API";
export const DISTRICTS = [
  { id: "downtown", label: "Downtown" },
  { id: "stocks", label: "Stock District" },
  { id: "outskirts", label: "New Town" },
  { id: "graveyard", label: "Graveyard" },
] as const;

type DistrictId = "downtown" | "stocks" | "outskirts";
type Status = "scaffolding" | "alive" | "cracking" | "collapsed";

export type Building = {
  id: string;
  current_pool: string;
  token_mint: string;
  symbol: string;
  name: string;
  district: DistrictId;
  mcap_usd: number;
  liquidity_usd: number;
  change_24h_pct: number | null;
  trades_5m: number;
  pool_created_at: string | null;
  status: Status;
  live: boolean;
  updated_at: string;
  stage: "bonding" | "graduated" | "dex";
  bonding_pct: number | null;
  migrated_to: string | null;
  price_usd: number | null;
  is_stock: boolean;
  issuer: string | null;
  flags: { is_nsfw: boolean };
};

export type Tombstone = {
  id: string;
  symbol: string;
  lived_seconds: number | null;
  peak_liquidity_usd: number;
  collapsed_at: string;
  tx: string | null;
  remover: string | null;
};

export type CityConfig = {
  downtownPages: number; // megafilter returns 20 pools a page
  downtownMinReserveUsd: number;
  stockPages: number;
  downtownEveryMs: number;
  stocksEveryMs: number;
  liveEveryMs: number;
  liveWindowMs: number; // a building is "live" if refreshed within this
  collapsedShowMs: number; // a collapsed building stays standing (fallen) this long, then only its tombstone
  maxTombstones: number;
  hourlyCallBudget: number;
};

export const CITY_DEFAULTS: CityConfig = {
  downtownPages: 5,
  downtownMinReserveUsd: 50_000,
  stockPages: 2,
  downtownEveryMs: 15 * 60_000,
  stocksEveryMs: 15 * 60_000,
  liveEveryMs: 2 * 60_000,
  liveWindowMs: 5 * 60_000,
  collapsedShowMs: 10 * 60_000,
  maxTombstones: 500,
  hourlyCallBudget: 1500,
};

export type CityDeps = {
  cg: <T>(path: string) => Promise<T>;
  now: () => number;
  callsThisHour: () => number;
  log?: (m: string) => void;
  /** Detector lookups for relay pools: status and stable building id. */
  status?: (pool: string) => Status | null;
  buildingId?: (pool: string) => string | null;
  /** Load and save tombstones so the graveyard survives restarts. */
  loadTombstones?: () => Promise<Tombstone[]>;
  saveTombstones?: (t: Tombstone[]) => Promise<void>;
};

type Included = { id?: string; type?: string; attributes?: { address?: string; symbol?: string; name?: string } };
type PoolRec = {
  raw: RawPool;
  district: DistrictId;
  updatedAt: number;
  symbol: string | null;
  name: string | null;
};

const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : NaN;
  return Number.isFinite(n) ? n : null;
};
const strip = (id: unknown) => (typeof id === "string" ? id.replace(/^solana_/, "") : null);

export function createCity(deps: CityDeps, cfg: Partial<CityConfig> = {}) {
  const c = { ...CITY_DEFAULTS, ...cfg };
  const log = deps.log ?? (() => {});
  const pools = new Map<string, PoolRec>(); // pool address -> latest data
  const stockChange = new Map<string, { change: number | null; price: number | null; mcap: number | null }>();
  const collapsedAt = new Map<string, number>(); // building id -> ms
  let tombstones: Tombstone[] = [];
  let lastDowntown = 0;
  let lastStocks = 0;
  let lastLive = 0;
  let lastSanityLog = 0;
  const SANITY_LOG_EVERY_MS = 10 * 60_000;
  const counts = { downtown: 0, stocks: 0, live: 0, errors: 0, skippedBudget: 0 };

  const overBudget = () => deps.callsThisHour() >= c.hourlyCallBudget;

  function tokenNames(included: Included[] | undefined) {
    const m = new Map<string, { symbol: string | null; name: string | null }>();
    for (const t of included ?? []) {
      const addr = t.attributes?.address ?? strip(t.id);
      if (addr) m.set(addr, { symbol: t.attributes?.symbol ?? null, name: t.attributes?.name ?? null });
    }
    return m;
  }

  function put(raw: RawPool, district: DistrictId, names?: Map<string, { symbol: string | null; name: string | null }>) {
    const s = poolToSample(raw, deps.now());
    if (!s) return;
    const prev = pools.get(s.poolId);
    // Never demote: a downtown or stock pool that the relay also polls keeps its district.
    const keep = prev && prev.district !== "outskirts" && district === "outskirts" ? prev.district : district;
    const t = names?.get(s.tokenMint);
    const fromName = typeof raw.attributes?.name === "string" ? String(raw.attributes.name).split(" / ") : [];
    const mintIsBase = strip(raw.relationships?.base_token?.data?.id) === s.tokenMint;
    pools.set(s.poolId, {
      raw,
      district: keep,
      updatedAt: deps.now(),
      symbol: t?.symbol ?? prev?.symbol ?? (mintIsBase ? fromName[0] : fromName[1]) ?? null,
      name: t?.name ?? prev?.name ?? null,
    });
  }

  async function megafilter(query: string, pages: number, district: DistrictId) {
    const seen: string[] = [];
    for (let page = 1; page <= pages; page++) {
      if (overBudget()) {
        counts.skippedBudget++;
        log("hourly call budget reached, city refresh paused");
        break;
      }
      const res = await deps.cg<{ data?: RawPool[]; included?: Included[] }>(
        `/onchain/pools/megafilter?networks=solana&include=base_token,quote_token&${query}&page=${page}`,
      );
      const names = tokenNames(res.included);
      for (const p of res.data ?? []) {
        put(p, district, names);
        const a = p.attributes?.address;
        if (typeof a === "string") seen.push(a);
      }
      if ((res.data ?? []).length < 20) break; // last page
    }
    return seen;
  }

  /** Drop pools of this district that are no longer in its list (the relay may still keep them as New Town). */
  function prune(district: DistrictId, keep: string[]) {
    const k = new Set(keep);
    for (const [addr, rec] of pools) if (rec.district === district && !k.has(addr)) pools.delete(addr);
  }

  // The deepest pools on Solana are fake tokens with absurd liquidity. Cap the query server-side so they
  // do not take the page slots that real Downtown pools need (the sanity filter alone would hide them after fetching).
  async function refreshDowntown() {
    const got = await megafilter(`sort=reserve_in_usd_desc&reserve_in_usd_min=${c.downtownMinReserveUsd}&reserve_in_usd_max=${MAX_LIQUIDITY_USD}`, c.downtownPages, "downtown");
    if (got.length) prune("downtown", got);
    counts.downtown++;
    lastDowntown = deps.now();
  }

  async function refreshStocks() {
    const got = await megafilter("quote_token_preset=rwa_stock&sort=reserve_in_usd_desc", c.stockPages, "stocks");
    if (got.length) prune("stocks", got);
    // The pool's price change is the other side's; ask for the stock tokens' own price and 24h change.
    const mints = [...new Set([...pools.values()].filter((p) => p.district === "stocks").map((p) => poolToSample(p.raw, 0)?.tokenMint).filter((m): m is string => !!m))];
    for (let i = 0; i < mints.length && !overBudget(); i += 30) {
      const chunk = mints.slice(i, i + 30);
      try {
        const r = await deps.cg<{ data?: { attributes?: Record<string, Record<string, unknown> | undefined> } }>(
          `/onchain/simple/networks/solana/token_price/${chunk.join(",")}?include_24hr_price_change=true&include_market_cap=true`,
        );
        const a = r.data?.attributes ?? {};
        for (const m of chunk) {
          stockChange.set(m, {
            price: num(a.token_prices?.[m]),
            change: num(a.h24_price_change_percentage?.[m]),
            mcap: num(a.market_cap_usd?.[m]),
          });
        }
      } catch (e) {
        counts.errors++;
        log(`stock prices failed: ${e}`);
      }
    }
    counts.stocks++;
    lastStocks = deps.now();
  }

  /** Fresh numbers for downtown and stock pools (relay pools are refreshed by the relay itself). */
  async function refreshLive() {
    const addrs = [...pools.entries()].filter(([, r]) => r.district !== "outskirts").map(([a]) => a);
    for (let i = 0; i < addrs.length; i += 50) {
      if (overBudget()) {
        counts.skippedBudget++;
        break;
      }
      const chunk = addrs.slice(i, i + 50);
      const res = await deps.cg<{ data?: RawPool[]; included?: Included[] }>(
        `/onchain/networks/solana/pools/multi/${chunk.join(",")}?include=base_token,quote_token`,
      );
      const names = tokenNames(res.included);
      for (const p of res.data ?? []) {
        const prev = pools.get(String(p.attributes?.address));
        if (prev) put(p, prev.district, names);
      }
    }
    counts.live++;
    lastLive = deps.now();
  }

  /** One scheduler tick: runs whichever refresh is due. Call every ~30 s. */
  async function tick() {
    const now = deps.now();
    const run = async (name: string, f: () => Promise<void>) => {
      try {
        await f();
      } catch (e) {
        counts.errors++;
        log(`${name} refresh failed: ${e instanceof Error ? e.message : e}`);
      }
    };
    if (now - lastDowntown >= c.downtownEveryMs) await run("downtown", refreshDowntown);
    if (now - lastStocks >= c.stocksEveryMs) await run("stocks", refreshStocks);
    if (now - lastLive >= c.liveEveryMs) await run("live", refreshLive);
    // Counts only: how many pools the sanity filter is hiding, per rule. First line comes after the first refresh.
    if (now - lastSanityLog >= SANITY_LOG_EVERY_MS) {
      lastSanityLog = now;
      const t = sanityTally();
      log(`sanity filter hiding ${Object.values(t).reduce((a, b) => a + b, 0)} pools: ${Object.entries(t).map(([k, v]) => `${k}=${v}`).join(" ")}`);
    }
  }

  /** Pools currently held that the sanity filter hides, counted per rule. Counts only. */
  function sanityTally() {
    const t = emptyTally();
    for (const [addr, rec] of pools) {
      const b = building(addr, rec);
      const r = b && rejectReason(b);
      if (r) t[r]++;
    }
    return t;
  }

  function building(addr: string, rec: PoolRec): Building | null {
    const a = rec.raw.attributes ?? {};
    const s = poolToSample(rec.raw, rec.updatedAt);
    if (!s) return null;
    const lp = a.launchpad_details as { graduation_percentage?: unknown; completed?: boolean; migrated_destination_pool_address?: string } | undefined;
    const onCurve = Boolean(lp && lp.completed !== true);
    const id = deps.buildingId?.(addr) ?? `solana:${addr}`;
    let status: Status = deps.status?.(addr) ?? (onCurve ? "scaffolding" : "alive");
    if (status === "collapsed" && !collapsedAt.has(id)) collapsedAt.set(id, deps.now());
    const mintIsBase = strip(rec.raw.relationships?.base_token?.data?.id) === s.tokenMint;
    const stock = rec.district === "stocks" ? stockChange.get(s.tokenMint) : undefined;
    const tx = a.transactions?.m5 ?? {};
    const priceUsd = stock?.price ?? num(mintIsBase ? a.base_token_price_usd : a.quote_token_price_usd);
    return {
      id,
      current_pool: addr,
      token_mint: s.tokenMint,
      symbol: rec.symbol ?? "?",
      name: rec.name ?? rec.symbol ?? "",
      district: rec.district,
      // Market cap where CoinGecko has it, else FDV. Only meaningful for the base side of a pool.
      mcap_usd: stock?.mcap ?? (mintIsBase ? num(a.market_cap_usd) ?? num(a.fdv_usd) ?? 0 : 0),
      liquidity_usd: s.reserveUsd,
      // Pool price change is the base token's. For a token on the quote side we have no honest number.
      change_24h_pct: stock ? stock.change : mintIsBase ? num(a.price_change_percentage?.h24) : null,
      trades_5m: (num(tx.buys) ?? 0) + (num(tx.sells) ?? 0),
      pool_created_at: typeof a.pool_created_at === "string" ? a.pool_created_at : null,
      status,
      live: deps.now() - rec.updatedAt <= c.liveWindowMs,
      updated_at: new Date(rec.updatedAt).toISOString(),
      stage: onCurve ? "bonding" : lp ? "graduated" : "dex",
      bonding_pct: onCurve ? num(lp?.graduation_percentage) : null,
      migrated_to: lp?.migrated_destination_pool_address ?? null,
      price_usd: priceUsd,
      is_stock: rec.district === "stocks",
      issuer: null,
      flags: { is_nsfw: false },
    };
  }

  function snapshot() {
    const now = deps.now();
    const byId = new Map<string, Building>();
    const rank = (d: DistrictId) => (d === "downtown" ? 0 : d === "stocks" ? 1 : 2);
    for (const [addr, rec] of pools) {
      const b = building(addr, rec);
      if (!b) continue;
      // Implausible pools (fake tokens with absurd numbers) never enter the snapshot, so they cannot win a token's slot below.
      if (rejectReason(b)) continue;
      // A collapsed building falls, stays a short while, then only its tombstone remains.
      const fell = collapsedAt.get(b.id);
      if (b.status === "collapsed" && fell != null && now - fell > c.collapsedShowMs) continue;
      // One building per id (a graduated token's old and new pool share one).
      const prev = byId.get(b.id);
      if (!prev || rank(b.district) < rank(prev.district) || (b.district === prev.district && b.liquidity_usd > prev.liquidity_usd)) {
        byId.set(b.id, b);
      }
    }
    // One building per token: the deepest pool, preferring Downtown and the Stock District.
    const byMint = new Map<string, Building>();
    for (const b of byId.values()) {
      const prev = byMint.get(b.token_mint);
      if (!prev || rank(b.district) < rank(prev.district) || (rank(b.district) === rank(prev.district) && b.liquidity_usd > prev.liquidity_usd)) {
        byMint.set(b.token_mint, b);
      }
    }
    const buildings = [...byMint.values()].sort((a, b) => rank(a.district) - rank(b.district) || b.liquidity_usd - a.liquidity_usd);
    return {
      generated_at: new Date(now).toISOString(),
      attribution: ATTRIBUTION,
      source: "live" as const,
      districts: DISTRICTS,
      buildings,
      tombstones: tombstones.slice(0, 200),
    };
  }

  /** From the relay: every collapse writes a tombstone, named from the pool we last saw. */
  /** Returns the named tombstone for a new collapse (for the stream), else undefined. */
  function onDetection(d: Detection): Tombstone | undefined {
    if (d.type !== "collapse") return undefined;
    if (tombstones.some((t) => t.id === d.tombstone.id)) return undefined;
    const pool = d.building_id.replace(/^solana:/, "");
    const rec = pools.get(pool) ?? [...pools.entries()].find(([a]) => deps.buildingId?.(a) === d.building_id)?.[1];
    const t: Tombstone = { ...d.tombstone, symbol: rec?.symbol ?? "?" };
    tombstones.unshift(t);
    tombstones = tombstones.slice(0, c.maxTombstones);
    collapsedAt.set(d.building_id, deps.now());
    void deps.saveTombstones?.(tombstones).catch(() => {});
    return t;
  }

  return {
    async load() {
      tombstones = (await deps.loadTombstones?.().catch(() => [])) ?? [];
    },
    /** From the relay: a New Town pool (new pools, launchpads, graduations). */
    onPool(raw: RawPool) {
      put(raw, "outskirts");
    },
    onDetection,
    tick,
    refreshDowntown,
    refreshStocks,
    refreshLive,
    snapshot,
    /** Tombstones that fell after `sinceMs`, newest first (for GET /v1/tombstones and the obituary card). */
    tombstonesSince(sinceMs: number, limit = 500) {
      return tombstones.filter((t) => Date.parse(t.collapsed_at) > sinceMs).slice(0, limit);
    },
    stats: () => ({
      pools: pools.size,
      by_district: [...pools.values()].reduce<Record<string, number>>((m, p) => ((m[p.district] = (m[p.district] ?? 0) + 1), m), {}),
      tombstones: tombstones.length,
      counts,
    }),
  };
}

export type City = ReturnType<typeof createCity>;
