import type { LifeExpectancy } from "./survival.js";
// GET /v1/building/:id/check: the building's check card, from real data.
//   Pool facts        /onchain/networks/solana/pools/{pool}?include=base_token,quote_token
//   Token facts       /onchain/networks/solana/tokens/{mint}/info  (mint/freeze authority, holder spread)
//   Top holders       /onchain/networks/solana/tokens/{mint}/top_holders?holders=10
//   Why it moved      /insights?coin_id=...  (only for tokens CoinGecko lists as coins)
//   Authorities are confirmed on-chain (mint account) when CoinGecko does not say.
// Verdict rules are Long Tail City's own (03-PROJECT-PLAN §8), stated on the card. Not financial advice.
import type { Building } from "./city.js";

export const DISCLAIMER = "These are Long Tail City's rules, not financial advice.";
export const ATTRIBUTION = "Powered by CoinGecko API";
const CACHE_MS = 5 * 60_000;
const INSIGHT_CACHE_MS = 30 * 60_000;

export type Authority = "revoked" | "active" | "unknown";
export type Verdict = "pass" | "caution" | "blocked";

export type CheckCard = {
  building_id: string;
  symbol: string;
  name: string;
  pool: string;
  token_mint: string;
  checked_at: string;
  liquidity_usd: number;
  pool_age_hours: number | null;
  trades_24h: number | null;
  unique_traders_24h: number | null;
  volume_24h_usd: number | null;
  mint_authority: Authority;
  freeze_authority: Authority;
  authority_source: "coingecko" | "chain" | null;
  holders_count: number | null;
  top10_holders_pct: number | null;
  top_holders: { address: string; label: string | null; percentage: number }[];
  insight: { title: string; description: string; posted_at: string } | null;
  verdict: Verdict;
  label: "Sturdy" | "Watch" | "Fragile";
  reasons: string[];
  life_expectancy: LifeExpectancy | null; // from the survival store; null until there's enough data
  disclaimer: string;
  attribution: string;
  source: "live";
};

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : NaN;
  return Number.isFinite(n) ? n : null;
};

/** CoinGecko gives "no" for revoked; "yes" or an address for active; null or anything else is unknown. */
export function readAuthority(x: unknown): Authority {
  if (typeof x !== "string") return "unknown";
  const v = x.trim().toLowerCase();
  if (v === "no" || v === "none" || v === "revoked") return "revoked";
  if (v === "yes" || v.length >= 32) return "active";
  return "unknown";
}

const usd = (n: number) => (n >= 999_500 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);

/** 03-PROJECT-PLAN §8. Most serious reasons first. */
export function verdictFor(f: {
  liquidity_usd: number;
  mint_authority: Authority;
  freeze_authority: Authority;
  collapsed: boolean;
  is_stock: boolean;
  pool_age_hours: number | null;
  top10_holders_pct: number | null;
}): { verdict: Verdict; reasons: string[] } {
  const blocked: string[] = [];
  const caution: string[] = [];
  const good: string[] = [];
  if (f.is_stock) blocked.push("Tokenized stocks are view-only in Long Tail City");
  if (f.collapsed) blocked.push("This building has collapsed");
  if (f.liquidity_usd < 10_000) blocked.push(`Liquidity under $10k (${usd(f.liquidity_usd)})`);
  else if (f.liquidity_usd < 50_000) caution.push(`Liquidity between $10k and $50k (${usd(f.liquidity_usd)})`);
  else good.push(`Liquidity above $50k (${usd(f.liquidity_usd)})`);
  if (f.mint_authority === "active") blocked.push("Mint authority not revoked: more tokens can be created");
  else if (f.mint_authority === "unknown") caution.push("Mint authority could not be confirmed");
  else good.push("Mint authority revoked");
  if (f.freeze_authority === "active") blocked.push("Freeze authority not revoked: holders can be frozen");
  else if (f.freeze_authority === "unknown") caution.push("Freeze authority could not be confirmed");
  else good.push("Freeze authority revoked");
  if (f.pool_age_hours != null && f.pool_age_hours < 24) caution.push(`Pool is under 24 hours old (${Math.max(0, Math.floor(f.pool_age_hours))}h)`);
  if (f.top10_holders_pct != null && f.top10_holders_pct > 50) caution.push(`Top 10 holders own ${Math.round(f.top10_holders_pct)}%`);
  else if (f.top10_holders_pct != null) good.push(`Top 10 holders own ${Math.round(f.top10_holders_pct)}%`);
  if (blocked.length) return { verdict: "blocked", reasons: [...blocked, ...caution] };
  if (caution.length) return { verdict: "caution", reasons: [...caution, ...good] };
  return { verdict: "pass", reasons: good };
}

const LABEL = { pass: "Sturdy", caution: "Watch", blocked: "Fragile" } as const;

export type CheckDeps = {
  cg: <T>(path: string) => Promise<T>;
  building: (id: string) => Promise<Building | null>;
  /** On-chain mint authorities: null fields mean revoked. Return undefined if the account can't be read. */
  mintAccount?: (mint: string) => Promise<{ mintAuthority: string | null; freezeAuthority: string | null } | undefined>;
  now: () => number;
  overBudget?: () => boolean;
  log?: (m: string) => void;
  /** Life expectancy from our survival store, or null when there isn't enough data. */
  life?: (buildingId: string) => LifeExpectancy | null;
};

// The survival record holds only pools we have seen since birth, all of them new. It says nothing
// about a token that has already traded for days, so past this age the card shows no number.
const LIFE_MAX_AGE_H = 48;

export class CheckError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function createCheck(deps: CheckDeps) {
  const cache = new Map<string, { at: number; card: CheckCard }>();
  const insights = new Map<string, { at: number; value: CheckCard["insight"] }>();
  const log = deps.log ?? (() => {});

  async function safe<T>(what: string, f: () => Promise<T>): Promise<T | null> {
    try {
      return await f();
    } catch (e) {
      log(`check: ${what} failed: ${e instanceof Error ? e.message : e}`);
      return null;
    }
  }

  async function insightFor(coinId: string | null): Promise<CheckCard["insight"]> {
    if (!coinId) return null;
    const hit = insights.get(coinId);
    if (hit && deps.now() - hit.at < INSIGHT_CACHE_MS) return hit.value;
    const r = await safe("insights", () => deps.cg<Raw[] | { data?: Raw[] }>(`/insights?coin_id=${encodeURIComponent(coinId)}&per_page=1`));
    if (r == null) return null; // failures are not cached
    const list = Array.isArray(r) ? r : (r.data ?? []);
    const first = list[0];
    const value =
      first && typeof first.title === "string"
        ? { title: first.title, description: String(first.description ?? ""), posted_at: String(first.posted_at ?? "") }
        : null;
    insights.set(coinId, { at: deps.now(), value });
    return value;
  }

  async function get(buildingId: string): Promise<CheckCard> {
    const hit = cache.get(buildingId);
    if (hit && deps.now() - hit.at < CACHE_MS) return hit.card;
    const b = await deps.building(buildingId);
    if (!b) throw new CheckError(404, "No such building in the city right now.");
    if (deps.overBudget?.()) {
      if (hit) return hit.card;
      throw new CheckError(503, "The check card is resting to save data credits. Try again in a few minutes.");
    }

    const [pool, info, holders] = await Promise.all([
      safe("pool", () => deps.cg<{ data?: Raw; included?: Raw[] }>(`/onchain/networks/solana/pools/${b.current_pool}?include=base_token,quote_token`)),
      safe("token info", () => deps.cg<{ data?: Raw }>(`/onchain/networks/solana/tokens/${b.token_mint}/info`)),
      safe("top holders", () => deps.cg<{ data?: Raw }>(`/onchain/networks/solana/tokens/${b.token_mint}/top_holders?holders=10`)),
    ]);

    const pa: Raw = pool?.data?.attributes ?? {};
    const ia: Raw = info?.data?.attributes ?? {};
    const tok = (pool?.included ?? []).find((t) => (t.attributes?.address ?? String(t.id ?? "").replace(/^solana_/, "")) === b.token_mint);
    const coinId: string | null = tok?.attributes?.coingecko_coin_id ?? ia.coingecko_coin_id ?? null;

    let mint = readAuthority(ia.mint_authority);
    let freeze = readAuthority(ia.freeze_authority);
    let authoritySource: CheckCard["authority_source"] = mint !== "unknown" || freeze !== "unknown" ? "coingecko" : null;
    if ((mint === "unknown" || freeze === "unknown") && deps.mintAccount) {
      const acct = await safe("mint account", () => deps.mintAccount!(b.token_mint));
      if (acct) {
        if (mint === "unknown") mint = acct.mintAuthority ? "active" : "revoked";
        if (freeze === "unknown") freeze = acct.freezeAuthority ? "active" : "revoked";
        authoritySource = authoritySource ?? "chain";
      }
    }

    const created = Date.parse(String(pa.pool_created_at ?? b.pool_created_at ?? ""));
    const ageH = Number.isFinite(created) ? (deps.now() - created) / 3_600_000 : null;
    const h24 = pa.transactions?.h24 ?? {};
    const buys = num(h24.buys);
    const sells = num(h24.sells);
    const liquidity = num(pa.reserve_in_usd) ?? b.liquidity_usd;
    const top10 = num(ia.holders?.distribution_percentage?.top_10);
    const topHolders = ((holders?.data?.attributes?.holders ?? []) as Raw[])
      .map((h) => ({ address: String(h.address ?? ""), label: typeof h.label === "string" ? h.label : null, percentage: num(h.percentage) ?? 0 }))
      .filter((h) => h.address)
      .slice(0, 10);

    const { verdict, reasons } = verdictFor({
      liquidity_usd: liquidity,
      mint_authority: mint,
      freeze_authority: freeze,
      collapsed: b.status === "collapsed",
      is_stock: b.is_stock,
      pool_age_hours: ageH,
      top10_holders_pct: top10,
    });

    const card: CheckCard = {
      building_id: b.id,
      symbol: b.symbol,
      name: b.name,
      pool: b.current_pool,
      token_mint: b.token_mint,
      checked_at: new Date(deps.now()).toISOString(),
      liquidity_usd: liquidity,
      pool_age_hours: ageH == null ? null : Math.round(ageH * 10) / 10,
      trades_24h: buys == null && sells == null ? null : (buys ?? 0) + (sells ?? 0),
      unique_traders_24h: num(h24.unique_traders),
      volume_24h_usd: num(pa.volume_usd?.h24),
      mint_authority: mint,
      freeze_authority: freeze,
      authority_source: authoritySource,
      holders_count: num(ia.holders?.count),
      top10_holders_pct: top10,
      top_holders: topHolders,
      insight: await insightFor(coinId),
      verdict,
      label: LABEL[verdict],
      reasons,
      // Not even asked for an old pool: the estimate would also enter the track record.
      life_expectancy: ageH != null && ageH > LIFE_MAX_AGE_H ? null : deps.life?.(buildingId) ?? null,
      disclaimer: DISCLAIMER,
      attribution: ATTRIBUTION,
      source: "live",
    };
    // A card built while CoinGecko failed everywhere is not cached, so the next tap retries.
    if (pool || info) cache.set(buildingId, { at: deps.now(), card });
    return card;
  }

  return { get };
}

export type Check = ReturnType<typeof createCheck>;
