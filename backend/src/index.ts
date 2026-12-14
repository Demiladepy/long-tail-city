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
import { createSurvival } from "./city/survival.js";
import { buildObituary, dayBefore, obituaryPng } from "./city/obituary.js";
import { poolToSample } from "./adapter.js";
import { readdir } from "node:fs/promises";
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
// Daily obituary: yesterday's (UTC) gravestones, as facts and a 1200x675 PNG for X.
let obitCache: { key: string; png: Buffer } | null = null;
async function todaysObituary() {
  if (!hasKey) {
    const m = (await mock("tombstones.json")) as { tombstones: Tombstone[] };
    const at = Date.parse(m.tombstones[0]?.collapsed_at ?? new Date().toISOString()) + 86_400_000;
    return buildObituary(m.tombstones, at, "mock");
  }
  const { start } = dayBefore(Date.now());
  return buildObituary(city.tombstonesSince(start - 1, 5000), Date.now(), "live");
}
app.get("/v1/obituary/today", async () => {
  const o = await todaysObituary();
  return { ...o, image_url: "/v1/obituary/today.png" };
});
app.get("/v1/obituary/today.png", async (_req, reply) => {
  const o = await todaysObituary();
  const key = `${o.source}:${o.date}:${o.count}:${o.total_peak_liquidity_usd}`;
  if (obitCache?.key !== key) obitCache = { key, png: obituaryPng(o) };
  return reply.header("content-type", "image/png").header("cache-control", "public, max-age=600").send(obitCache.png);
});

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
// Survival store: births and deaths we record ourselves -> life expectancy (plan §6).
const DATA_DIR = path.resolve(process.cwd(), "data");
const SURVIVAL_FILE = path.join(DATA_DIR, "survival.json");
const survival = createSurvival({
  now: () => Date.now(),
  load: async () => JSON.parse(await readFile(SURVIVAL_FILE, "utf8")),
  save: async (d) => {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(SURVIVAL_FILE + ".tmp", JSON.stringify(d));
    await (await import("node:fs/promises")).rename(SURVIVAL_FILE + ".tmp", SURVIVAL_FILE);
  },
  log: (m) => app.log.warn(m),
});
await survival.load();
if (survival.stats().pools === 0) {
  // First start: seed from any recorder files in data/ (e.g. events captured before deploy).
  const files = (await readdir(DATA_DIR).catch(() => [] as string[])).filter((f) => /^events-.*\.jsonl$/.test(f)).sort();
  for (const f of files) {
    for (const line of (await readFile(path.join(DATA_DIR, f), "utf8")).split("\n")) if (line) survival.ingestRecorded(line);
  }
  if (files.length) app.log.info(`survival: seeded from ${files.length} recorder file(s): ${JSON.stringify(survival.stats())}`);
}
setInterval(() => void survival.flush(), 60_000);

const check = createCheck({
  life: (id) => survival.estimate(id),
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
      const det = d as Detection;
      if (det.type === "collapse") {
        survival.death(det.building_id, Date.parse(det.tombstone?.collapsed_at ?? det.ts), det.tombstone?.lived_seconds ?? null);
      }
      const tombstone = city.onDetection(det);
      stream.onDetection(d as Detection, tombstone);
    },
    onPool: (p) => {
      city.onPool(p);
      // A birth only if the pool really is new (created in the last day).
      const sample = poolToSample(p, Date.now());
      const born = Date.parse(String(p.attributes?.pool_created_at ?? ""));
      if (sample && Number.isFinite(born) && Date.now() - born < 24 * 3_600_000) {
        survival.birth(`solana:${sample.poolId}`, born, sample.reserveUsd ?? null);
      }
    },
  });
}
// Downtown, the Stock District and live numbers. Off with CITY_ENABLED=false, and without a key.
if (hasKey && process.env.CITY_ENABLED !== "false") {
  const tick = () => void city.tick().catch((e) => app.log.error(e));
  tick();
  setInterval(tick, 30_000);
}
