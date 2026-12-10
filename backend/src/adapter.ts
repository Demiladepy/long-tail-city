// Turns raw CoinGecko responses into the detector's input types. Pure functions, no network.
// Shapes come from CoinGecko's docs: multi-pool data, liquidity events, OnchainNewToken.
import type { PoolSample, RemoveEvent } from "./detector.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RawPool = { id?: string; attributes?: Record<string, any>; relationships?: Record<string, any> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RawEvent = { id?: string; attributes?: Record<string, any> };

const strip = (id: unknown): string | null => (typeof id === "string" ? id.replace(/^solana_/, "") : null);
const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : NaN;
  return Number.isFinite(n) ? n : null;
};

// Wrapped SOL, USDC, USDT. A pool's "token" is its non-quote side, so a SOL/X pool
// belongs to X, not to SOL (otherwise unrelated pools would look like the same token).
const QUOTES = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export function poolToSample(p: RawPool, nowMs: number): PoolSample | null {
  const a = p.attributes;
  if (!a) return null;
  const poolId: string | null = typeof a.address === "string" ? a.address : strip(p.id);
  const reserve = num(a.reserve_in_usd);
  const base = strip(p.relationships?.base_token?.data?.id);
  const quote = strip(p.relationships?.quote_token?.data?.id);
  if (!poolId || reserve === null || (!base && !quote)) return null;

  const mint = base && !QUOTES.has(base) ? base : quote && !QUOTES.has(quote) ? quote : (base ?? quote)!;
  const sample: PoolSample = { poolId, tokenMint: mint, ts: nowMs, reserveUsd: reserve };

  const created = typeof a.pool_created_at === "string" ? Date.parse(a.pool_created_at) : NaN;
  if (Number.isFinite(created)) sample.poolCreatedAt = created;

  // launchpad_details exists only for launchpad (bonding-curve) pools.
  const lp = a.launchpad_details;
  if (lp && typeof lp === "object") {
    const pointer =
      lp.completed === true && typeof lp.migrated_destination_pool_address === "string"
        ? lp.migrated_destination_pool_address
        : null;
    // Graduated but destination not known yet: the old pool's reserve is about to hit zero.
    // Keep treating it as "on the curve" until the pointer shows up, so it never reads as a collapse.
    sample.bondingCurve = lp.completed !== true || pointer === null;
    if (pointer) sample.migratedToPool = pointer;
  }
  return sample;
}

export function liquidityEventToRemove(poolId: string, e: RawEvent): RemoveEvent | null {
  const a = e.attributes;
  if (!a || a.kind !== "remove" || typeof a.tx_hash !== "string") return null;
  const ts = typeof a.block_timestamp === "string" ? Date.parse(a.block_timestamp) : NaN;
  if (!Number.isFinite(ts)) return null;
  const usd = num(a.volume_in_usd);
  return {
    poolId,
    ts,
    tx: a.tx_hash,
    remover: typeof a.tx_from_address === "string" ? a.tx_from_address : "unknown",
    amountUsd: usd ?? undefined,
  };
}

export type NewTokenEvent = {
  type: "launchpad_new" | "launchpad_graduated" | "dex_new";
  token: string;
  symbol: string | null;
  pool: string | null; // launchpad pool, destination pool, or first pool (see CoinGecko docs)
  fromPool: string | null; // launchpad pool a token graduated from
  ts: number; // ms
};

const TYPES = new Set(["launchpad_new", "launchpad_graduated", "dex_new"]);

export function parseNewTokenMessage(raw: string): NewTokenEvent | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const ty = m.ty;
  if (typeof ty !== "string" || !TYPES.has(ty)) return null;
  if (typeof m.n === "string" && m.n !== "solana") return null;
  if (typeof m.ta !== "string") return null;
  const t = typeof m.t === "number" ? m.t * 1000 : Date.now();
  return {
    type: ty as NewTokenEvent["type"],
    token: m.ta,
    symbol: typeof m.tsy === "string" ? m.tsy : null,
    pool: typeof m.pa === "string" ? m.pa : null,
    fromPool: typeof m.fpa === "string" ? m.fpa : null,
    ts: t,
  };
}
