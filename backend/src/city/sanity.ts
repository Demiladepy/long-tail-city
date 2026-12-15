// Snapshot sanity filter. CoinGecko lists pools for fake tokens (BTC at $39 trillion, copycat
// "OPENAI", "SpaceX", ...) with absurd liquidity and no trades. They are not part of the long
// tail we show, and they would sit on top of Downtown. This file decides, from the numbers
// alone, which pools are implausible. A missing number never triggers a rule and is never invented.
//
// Constants are tuned from the live snapshot of 15 Dec 2026 (280 buildings): 182 were under
// $1M liquidity, none between $1M and $1B, and 98 above $1B. See docs/LIMITS.md.

/** Real pools in the live snapshot all sat under $1M. Anything over this is not a believable pool. */
export const MAX_LIQUIDITY_USD = 100_000_000;
/** Market cap above this is larger than any real token; fake listings report up to 1.7e18. */
export const MAX_MCAP_USD = 1_000_000_000_000;
/** Market cap more than this many times the liquidity is a quoted price nobody can trade at. */
export const MAX_MCAP_TO_LIQUIDITY = 1000;
/** A pool this deep with no trades in the last 5 minutes is treated as dead data, not a market. */
export const DEAD_POOL_MIN_LIQUIDITY_USD = 10_000_000;
/**
 * A deep pool worth about as much as the whole token holds the token's own supply and almost nothing
 * on the other side, so the liquidity is only the token's own quoted price. Seen live on 15 Dec 2026:
 * four pools of $72M to $92M, each within 0.2% of its token's market cap, with 1 to 4 trades in 5 minutes.
 * Small pools are exempt: a new launch really can have most of its supply in the pool.
 */
export const OWN_SUPPLY_MIN_LIQUIDITY_USD = 1_000_000;
export const OWN_SUPPLY_SHARE = 0.9;

export type SanityInput = {
  liquidity_usd?: number | null;
  mcap_usd?: number | null;
  trades_5m?: number | null;
};

export type SanityRule = "liquidity_cap" | "mcap_cap" | "mcap_to_liquidity" | "deep_but_no_trades" | "own_supply_pool";

export const SANITY_RULES: readonly SanityRule[] = ["liquidity_cap", "mcap_cap", "mcap_to_liquidity", "deep_but_no_trades", "own_supply_pool"];

const known = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** The first rule a pool breaks, or null if it is plausible. */
export function rejectReason(p: SanityInput): SanityRule | null {
  const liq = p.liquidity_usd;
  const mcap = p.mcap_usd;
  const trades = p.trades_5m;
  if (known(liq) && liq > MAX_LIQUIDITY_USD) return "liquidity_cap";
  if (known(mcap) && mcap > MAX_MCAP_USD) return "mcap_cap";
  if (known(liq) && known(mcap) && liq > 0 && mcap > 0 && mcap / liq > MAX_MCAP_TO_LIQUIDITY) return "mcap_to_liquidity";
  if (known(liq) && liq >= DEAD_POOL_MIN_LIQUIDITY_USD && trades === 0) return "deep_but_no_trades";
  if (known(liq) && known(mcap) && mcap > 0 && liq >= OWN_SUPPLY_MIN_LIQUIDITY_USD && liq / mcap >= OWN_SUPPLY_SHARE) return "own_supply_pool";
  return null;
}

export function isPlausiblePool(p: SanityInput): boolean {
  return rejectReason(p) === null;
}

export type SanityTally = Record<SanityRule, number>;
export const emptyTally = (): SanityTally => ({ liquidity_cap: 0, mcap_cap: 0, mcap_to_liquidity: 0, deep_but_no_trades: 0, own_supply_pool: 0 });
