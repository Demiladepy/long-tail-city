// Server-side CoinGecko client. The key never leaves this process.
// Confirm endpoint paths against the current CoinGecko API reference.
const BASE = "https://pro-api.coingecko.com/api/v3";

let callsThisHour = 0;
let hourStart = Date.now();

export function creditStats() {
  return { callsThisHour, hourStartedAt: new Date(hourStart).toISOString() };
}

export async function cg<T>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");

  if (Date.now() - hourStart > 3_600_000) {
    hourStart = Date.now();
    callsThisHour = 0;
  }
  callsThisHour += 1;
  console.log(`[cg] call #${callsThisHour} this hour -> ${path}`);

  const res = await fetch(`${BASE}${path}`, {
    headers: { "x-cg-pro-api-key": key, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status} for ${path}`);
  return (await res.json()) as T;
}

// Top Solana pools. VERIFY the exact path/params in the docs.
export function topSolanaPools() {
  return cg<unknown>("/onchain/networks/solana/pools?page=1");
}
