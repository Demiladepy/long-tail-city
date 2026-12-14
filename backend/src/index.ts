import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { cg, creditStats, topSolanaPools } from "./coingecko.js";
import { relayDetector, relayStats, startRelay } from "./relay.js";
import { createCity, type Tombstone } from "./city/city.js";
import { createStreamHub } from "./city/stream.js";
import { CheckError, createCheck } from "./city/check.js";
import { address, createSolanaRpc } from "@solana/kit";
import type { Detection } from "./detector.js";
import { mkdir, writeFile } from "node:fs/promises";
import { alertOnDetection, registerWallet } from "./wallet/routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const mocksDir = path.resolve(here, "../../docs/mocks");
const mock = async (name: string) =>
  JSON.parse(await readFile(path.join(mocksDir, name), "utf8"));

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, ...creditStats() }));

// Mock endpoints: the app and wallet people build against these first.
// The live city (src/city/city.ts). Without a CoinGecko key the server serves the contract
// mocks and marks them `source: "mock"`, so the app labels them and never calls them live.
const hasKey = Boolean(process.env.COINGECKO_API_KEY);
const dataDir = path.resolve(process.cwd(), "data");
const tombFile = path.join(dataDir, "tombstones.json");
const city = createCity(
  {
    cg,
    now: () => Date.now(),
    callsThisHour: () => creditStats().callsThisHour,
    log: (m) => app.log.info(`[city] ${m}`),
    status: (pool) => relayDetector.status(pool),
    buildingId: (pool) => relayDetector.buildingId(pool),
    loadTombstones: async () => JSON.parse(await readFile(tombFile, "utf8")) as Tombstone[],
    saveTombstones: async (t) => {
      await mkdir(dataDir, { recursive: true });
      await writeFile(tombFile, JSON.stringify(t));
    },
  },
  {
    hourlyCallBudget: Number(process.env.HOURLY_CALL_BUDGET ?? 1500),
    downtownPages: Number(process.env.DOWNTOWN_PAGES ?? 5),
  },
);
await city.load();
let cached: { at: number; value: unknown } | null = null;
// One source for the city, so Your Block maps holdings to the same buildings the app draws.
// Built at most every 5 s: one build serves every phone.
const snapshot = async () => {
  if (!hasKey) return { ...(await mock("snapshot.json")), source: "mock" };
  if (!cached || Date.now() - cached.at > 5_000) cached = { at: Date.now(), value: city.snapshot() };
  return cached.value as ReturnType<typeof city.snapshot>;
};
app.get("/v1/city/snapshot", async () => snapshot());
// Graveyard since a time (default: the last 24 h). Real collapses only; mock without a key.
app.get("/v1/tombstones", async (req, reply) => {
  const raw = (req.query as { since?: string }).since;
  const since = raw ? Date.parse(raw) : Date.now() - 24 * 3_600_000;
  if (!Number.isFinite(since)) return reply.code(400).send({ error: "since must be an ISO date, e.g. 2026-12-14T00:00:00Z" });
  if (!hasKey) return { ...(await mock("tombstones.json")), source: "mock" };
  return {
    since: new Date(since).toISOString(),
    generated_at: new Date().toISOString(),
    tombstones: city.tombstonesSince(since),
    attribution: "Powered by CoinGecko API",
    source: "live",
  };
});
// The check card. Without a CoinGecko key: the contract mock, marked as mock.
const mainnet = createSolanaRpc(process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com");
const check = createCheck({
  cg,
  now: () => Date.now(),
  overBudget: () => creditStats().callsThisHour >= Number(process.env.HOURLY_CALL_BUDGET ?? 1500),
  log: (m) => app.log.warn(m),
  building: async (id) => city.snapshot().buildings.find((b) => b.id === id || b.current_pool === id) ?? null,
  mintAccount: async (mint) => {
    const r = await mainnet.getAccountInfo(address(mint), { encoding: "jsonParsed" }).send();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const info = (r.value?.data as any)?.parsed?.info;
    if (!info || !("mintAuthority" in info)) return undefined;
    return { mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null };
  },
});
app.get("/v1/building/:id/check", async (req, reply) => {
  if (!hasKey) return { ...(await mock("building-check.json")), source: "mock" };
  try {
    return await check.get(decodeURIComponent((req.params as { id: string }).id));
  } catch (e) {
    if (e instanceof CheckError) return reply.code(e.status).send({ error: e.message });
    throw e;
  }
});

// Debug routes: only with ?token=<DEBUG_TOKEN> (or header x-debug-token). Without DEBUG_TOKEN set
// they are off. /debug/pools spends CoinGecko credits, so it must never be open to the public.
app.addHook("onRequest", async (req, reply) => {
  if (!req.url.startsWith("/debug/")) return;
  const want = process.env.DEBUG_TOKEN;
  const got = (req.headers["x-debug-token"] as string | undefined) ?? new URL(req.url, "http://x").searchParams.get("token");
  if (!want || got !== want) return reply.code(404).send({ message: "Not found" });
});
app.get("/debug/pools", async () => topSolanaPools());
app.get("/debug/relay", async () => relayStats());
app.get("/debug/city", async () => ({ ...city.stats(), stream: stream.stats() }));

// Seat C: watch, push, flag (devnet), swap (Jupiter, mainnet).
// Also serves /v1/block/:wallet (holdings + watched + Seeker ID).
const wallet = await registerWallet(app, {
  buildings: async () => (await snapshot()).buildings,
  // Buys are gated by the real check card. Without live data there is no verdict, so no buys.
  verdict: async (id) => (hasKey ? (await check.get(id)).verdict : null),
});

// WSS /v1/city/stream: crack, graduate and collapse as they happen; rise, trades and price
// from comparing snapshots every 5 s. The app resyncs from the snapshot now and then.
const stream = createStreamHub({ log: (m) => app.log.debug(`[stream] ${m}`) });
stream.attach(app.server);

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
setInterval(() => void snapshot().then((s) => stream.onSnapshot(s)).catch((e) => app.log.error(e)), 5_000);

const alert = alertOnDetection(wallet.pusher, wallet.block);
if (process.env.RELAY_ENABLED === "true") {
  void startRelay({
    onDetection: (d) => {
      alert(d);
      const tombstone = city.onDetection(d as Detection);
      stream.onDetection(d as Detection, tombstone);
    },
    onPool: (p) => city.onPool(p),
  });
}
// Downtown, the Stock District and live numbers. Off with CITY_ENABLED=false, and without a key.
if (hasKey && process.env.CITY_ENABLED !== "false") {
  const tick = () => void city.tick().catch((e) => app.log.error(e));
  tick();
  setInterval(tick, 30_000);
}
