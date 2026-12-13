// Your Block: wallet holdings (CoinGecko wallet balances + PnL) mapped to buildings,
// plus watched buildings (no holdings needed), plus Seeker ID and the Genesis Token badge.
//   GET https://pro-api.coingecko.com/api/v3/onchain/wallets/{address}/balances?networks=solana
//   GET https://pro-api.coingecko.com/api/v3/onchain/wallets/{address}/pnl?networks=solana
// One call each per wallet per cache window: every phone that opens the same block shares it.

export const BLOCK_TTL_MS = 60_000;
export const SEEKER_TTL_MS = 10 * 60_000;
export const ATTRIBUTION = "Powered by CoinGecko API";

/** The subset of a snapshot building the block needs. */
export type CityBuilding = {
  id: string;
  token_mint: string;
  symbol: string;
  name?: string;
  status: string;
  district?: string;
  liquidity_usd?: number;
};

export type CgBalance = {
  network: string;
  address: string;
  token_type: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingecko_coin_id?: string | null;
  balance_raw: string | null;
  balance: string | null;
  price_usd: string | number | null;
  value_usd: string | number | null;
  h24_price_change_percentage?: string | number | null;
};

export type CgPnlToken = {
  network: string;
  address: string;
  realized_pnl_usd: string | number | null;
  unrealized_pnl_usd: string | number | null;
  average_buy_price_usd?: string | number | null;
  total_buy_usd?: string | number | null;
};

export type SeekerIdentity = {
  /** e.g. "alice.skr". `primary` = the name the wallet picked; `owned` = first name it holds (not proof of identity). */
  name: string | null;
  name_source: "primary" | "owned" | null;
  genesis: boolean;
  genesis_mint: string | null;
};

export type BlockDeps = {
  cg: <T>(path: string) => Promise<T>;
  buildings: () => Promise<CityBuilding[]>;
  watched: (deviceId: string) => string[];
  seeker: (wallet: string) => Promise<SeekerIdentity>;
  now: () => number;
  log?: (m: string) => void;
};

export type Holding = {
  held: true;
  building_id: string | null; // null: this token has no building in the city (yet)
  mint: string;
  symbol: string | null;
  name: string | null;
  status: string | null;
  balance: string;
  balance_raw: string | null;
  decimals: number | null;
  price_usd: number | null;
  value_usd: number | null;
  change_24h_pct: number | null;
  unrealized_pnl_usd: number | null;
  realized_pnl_usd: number | null;
  native: boolean;
};

export type Watched = {
  held: false;
  building_id: string;
  mint: string | null;
  symbol: string | null;
  status: string | null;
};

function n(v: unknown): number | null {
  if (v == null || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/** balance_raw / 10^decimals as an exact decimal string (the docs' rule when `balance` is null). */
export function rawToUi(raw: string | null, decimals: number | null): string {
  if (!raw || !/^\d+$/.test(raw) || decimals == null) return "0";
  const p = raw.padStart(decimals + 1, "0");
  const whole = p.slice(0, p.length - decimals) || "0";
  const frac = decimals ? p.slice(-decimals).replace(/0+$/, "") : "";
  return `${BigInt(whole).toString()}${frac ? `.${frac}` : ""}`;
}

export function createBlock(deps: BlockDeps) {
  const log = deps.log ?? (() => {});
  const holdingsCache = new Map<string, { at: number; value: Promise<HoldingsResult> }>();
  const seekerCache = new Map<string, { at: number; value: Promise<SeekerIdentity> }>();
  // Which buildings each wallet held when its block last loaded: lets a crack alert reach holders
  // without spending a CoinGecko call per alert.
  const heldBy = new Map<string, Set<string>>();

  type HoldingsResult = {
    total_value_usd: number | null;
    total_unrealized_pnl_usd: number | null;
    total_realized_pnl_usd: number | null;
    balances: CgBalance[];
    pnl: Map<string, CgPnlToken>;
  };

  async function fetchHoldings(wallet: string): Promise<HoldingsResult> {
    const q = "networks=solana";
    const [bal, pnl] = await Promise.all([
      deps.cg<{ data: { attributes: { total_value_usd: unknown; balances: CgBalance[] } } }>(
        `/onchain/wallets/${wallet}/balances?${q}&per_page=100`,
      ),
      // PnL is a bonus: the block still shows if it fails.
      deps
        .cg<{
          data: { attributes: { total_realized_pnl_usd: unknown; total_unrealized_pnl_usd: unknown; token_stats?: CgPnlToken[] } };
        }>(`/onchain/wallets/${wallet}/pnl?${q}&per_page=300`)
        .catch((e) => {
          log(`pnl failed for ${wallet}: ${e}`);
          return null;
        }),
    ]);
    const pnlMap = new Map<string, CgPnlToken>();
    for (const t of pnl?.data?.attributes?.token_stats ?? []) if (t.network === "solana") pnlMap.set(t.address, t);
    return {
      total_value_usd: n(bal.data.attributes.total_value_usd),
      total_unrealized_pnl_usd: n(pnl?.data?.attributes?.total_unrealized_pnl_usd),
      total_realized_pnl_usd: n(pnl?.data?.attributes?.total_realized_pnl_usd),
      balances: (bal.data.attributes.balances ?? []).filter((b) => b.network === "solana"),
      pnl: pnlMap,
    };
  }

  function cached<T>(map: Map<string, { at: number; value: Promise<T> }>, key: string, ttl: number, load: () => Promise<T>) {
    const hit = map.get(key);
    if (hit && deps.now() - hit.at < ttl) return hit.value;
    const value = load();
    map.set(key, { at: deps.now(), value });
    value.catch(() => map.delete(key)); // never cache a failure
    if (map.size > 2000) map.delete(map.keys().next().value!);
    return value;
  }

  return {
    /** Wallets known to hold this building (from their last loaded block). */
    holdersOf(buildingId: string) {
      const out = new Set<string>();
      for (const [w, ids] of heldBy) if (ids.has(buildingId)) out.add(w);
      return out;
    },

    async get({ wallet, deviceId }: { wallet?: string | null; deviceId?: string | null }) {
      const buildings = await deps.buildings();
      const byMint = new Map<string, CityBuilding>();
      const byId = new Map<string, CityBuilding>();
      for (const b of buildings) {
        byId.set(b.id, b);
        // A token can have several pools; keep the deepest one as its building.
        const prev = byMint.get(b.token_mint);
        if (!prev || (b.liquidity_usd ?? 0) > (prev.liquidity_usd ?? 0)) byMint.set(b.token_mint, b);
      }

      let holdings: Holding[] | null = null;
      let holdingsError: string | null = null;
      let totals = { total_value_usd: null as number | null, total_unrealized_pnl_usd: null as number | null, total_realized_pnl_usd: null as number | null };
      let seeker: SeekerIdentity | null = null;

      if (wallet) {
        const [h, s] = await Promise.allSettled([
          cached(holdingsCache, wallet, BLOCK_TTL_MS, () => fetchHoldings(wallet)),
          cached(seekerCache, wallet, SEEKER_TTL_MS, () => deps.seeker(wallet)),
        ]);
        if (s.status === "fulfilled") seeker = s.value;
        else log(`seeker lookup failed for ${wallet}: ${s.reason}`);

        if (h.status === "fulfilled") {
          const r = h.value;
          totals = { total_value_usd: r.total_value_usd, total_unrealized_pnl_usd: r.total_unrealized_pnl_usd, total_realized_pnl_usd: r.total_realized_pnl_usd };
          holdings = r.balances
            .map((b): Holding => {
              const native = b.token_type === "native";
              const building = native ? null : byMint.get(b.address) ?? null;
              const p = r.pnl.get(b.address);
              return {
                held: true,
                building_id: building?.id ?? null,
                mint: b.address,
                symbol: b.symbol ?? building?.symbol ?? null,
                name: b.name ?? building?.name ?? null,
                status: building?.status ?? null,
                balance: b.balance ?? rawToUi(b.balance_raw, b.decimals),
                balance_raw: b.balance_raw,
                decimals: b.decimals,
                price_usd: n(b.price_usd),
                value_usd: n(b.value_usd),
                change_24h_pct: n(b.h24_price_change_percentage),
                unrealized_pnl_usd: n(p?.unrealized_pnl_usd),
                realized_pnl_usd: n(p?.realized_pnl_usd),
                native,
              };
            })
            // Buildings first (they can crack), then by value.
            .sort((a, b) => Number(b.building_id != null) - Number(a.building_id != null) || (b.value_usd ?? 0) - (a.value_usd ?? 0));
        } else {
          const msg = String((h.reason as Error)?.message ?? h.reason);
          holdingsError = /API_KEY is not set/.test(msg)
            ? "Holdings are not available yet: the server has no CoinGecko key."
            : "Could not load holdings right now. Watched buildings still work.";
          log(`holdings failed for ${wallet}: ${msg}`);
        }
      }

      const heldIds = new Set((holdings ?? []).map((h) => h.building_id).filter((x): x is string => x != null));
      if (wallet && holdings) heldBy.set(wallet, heldIds);
      const watched: Watched[] = (deviceId ? deps.watched(deviceId) : [])
        .filter((id) => !heldIds.has(id))
        .map((id) => {
          const b = byId.get(id);
          return { held: false, building_id: id, mint: b?.token_mint ?? null, symbol: b?.symbol ?? null, status: b?.status ?? null };
        });

      return {
        wallet: wallet ?? null,
        generated_at: new Date(deps.now()).toISOString(),
        attribution: ATTRIBUTION,
        seeker,
        ...totals,
        holdings,
        holdings_error: holdingsError,
        watched,
      };
    },
  };
}

export type Block = ReturnType<typeof createBlock>;
