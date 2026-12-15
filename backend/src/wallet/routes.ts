// Seat C endpoints: watch, push, test alert, exit timings, devnet flag, Jupiter swap.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  type KeyPairSigner,
  createKeyPairSignerFromBytes,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  devnet as devnetUrl,
  lamports,
  type Signature,
  type Base64EncodedWireTransaction,
} from "@solana/kit";
import { type Block, type CityBuilding, createBlock } from "./block.js";
import { cg } from "../coingecko.js";
import { createFlag, FlagError, isAddress } from "./flag.js";
import { createSeekerLookup } from "./seeker.js";
import { createPusher, type CrackInput, type Pusher } from "./push.js";
import { createStore, type Store, usageStats } from "./store.js";
import { createSwap, SwapError, type Verdict } from "./swap.js";

type Status = "processed" | "confirmed" | "finalized" | "failed" | null;

function statusFrom(rpc: { getSignatureStatuses: ReturnType<typeof createSolanaRpc>["getSignatureStatuses"] }) {
  return async (signature: string): Promise<Status> => {
    const { value } = await rpc.getSignatureStatuses([signature as Signature]).send();
    const s = value[0];
    if (!s) return null;
    if (s.err) return "failed";
    return (s.confirmationStatus as Status) ?? "processed";
  };
}

/** Devnet fee payer for the flag. From env, else a key generated once and kept in data/ (git-ignored). */
async function loadFeePayer(log: (m: string) => void): Promise<KeyPairSigner> {
  const env = process.env.FLAG_FEE_PAYER_SECRET;
  if (env) return createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(env)));
  const file = path.resolve(process.cwd(), "data", "flag-fee-payer.json");
  let priv: Uint8Array;
  try {
    priv = new Uint8Array(JSON.parse(await readFile(file, "utf8")));
  } catch {
    priv = new Uint8Array(randomBytes(32));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify([...priv]));
    log(`generated a devnet fee payer in ${file}`);
  }
  return createKeyPairSignerFromPrivateKeyBytes(priv);
}

export type WalletOptions = {
  store?: Store;
  /** Building verdict for the gated buy; wire this to the real check card when it is live. */
  verdict?: (buildingId: string) => Promise<Verdict | null>;
  fetchImpl?: typeof fetch;
  /** The city's buildings (same source as /v1/city/snapshot), to map holdings to buildings. */
  buildings?: () => Promise<CityBuilding[]>;
};

export async function registerWallet(app: FastifyInstance, opts: WalletOptions = {}) {
  const log = (m: string) => app.log.info(`[wallet] ${m}`);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const store = opts.store ?? createStore();
  await store.load();

  const pusher = createPusher({
    store,
    fetch: fetchImpl,
    now: () => new Date(),
    accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
    log,
  });

  const devnet = createSolanaRpc(devnetUrl(process.env.DEVNET_RPC_URL || "https://api.devnet.solana.com"));
  const feePayer = await loadFeePayer(log);
  const flag = createFlag({
    feePayer,
    latestBlockhash: async () => (await devnet.getLatestBlockhash({ commitment: "confirmed" }).send()).value,
    send: (wire) =>
      devnet.sendTransaction(wire as Base64EncodedWireTransaction, { encoding: "base64", preflightCommitment: "confirmed" }).send(),
    status: statusFrom(devnet),
    now: () => Date.now(),
    log,
  });
  void topUpFeePayer(devnet, feePayer, log);

  const mainnetUrl = process.env.MAINNET_RPC_URL;
  const swap = createSwap({
    fetch: fetchImpl,
    apiKey: process.env.JUPITER_API_KEY || undefined,
    now: () => Date.now(),
    verdict: opts.verdict,
    buildingForMint: async (mint) => {
      const bs = (await opts.buildings?.()) ?? [];
      const mine = bs.filter((b) => b.token_mint === mint).sort((a, b) => (b.liquidity_usd ?? 0) - (a.liquidity_usd ?? 0));
      return mine[0] ? { id: mine[0].id, token_mint: mine[0].token_mint } : null;
    },
    mintOfBuilding: async (id) => ((await opts.buildings?.()) ?? []).find((b) => b.id === id)?.token_mint ?? null,
    status: mainnetUrl ? statusFrom(createSolanaRpc(mainnetUrl)) : undefined,
  });

  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof FlagError || e instanceof SwapError) {
      return reply.code(e.status).send({ error: e.message, code: (e as SwapError).code ?? null });
    }
    app.log.error(e);
    return reply.code(500).send({ error: "Something went wrong on our side." });
  };
  const deviceOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(s);
  const buildingOk = (s: unknown): s is string => typeof s === "string" && /^solana:[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

  // ---- Watch (no wallet or holdings needed) ----
  app.post("/v1/watch", async (req, reply) => {
    const { device_id, building_id } = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(device_id) || !buildingOk(building_id)) return reply.code(400).send({ error: "device_id and building_id are required" });
    try {
      return { ok: true, building_ids: store.watch(device_id, building_id) };
    } catch {
      return reply.code(409).send({ error: "You are watching the most buildings allowed. Unwatch one first." });
    }
  });
  app.delete("/v1/watch", async (req, reply) => {
    const { device_id, building_id } = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(device_id) || !buildingOk(building_id)) return reply.code(400).send({ error: "device_id and building_id are required" });
    return { ok: true, building_ids: store.unwatch(device_id, building_id) };
  });
  app.get("/v1/watch/:device_id", async (req, reply) => {
    const { device_id } = req.params as { device_id: string };
    if (!deviceOk(device_id)) return reply.code(400).send({ error: "bad device_id" });
    return { building_ids: store.watched(device_id) };
  });

  // ---- Push ----
  app.post("/v1/push/register", async (req, reply) => {
    const { device_id, expo_push_token, wallet } = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(device_id)) return reply.code(400).send({ error: "device_id is required" });
    if (expo_push_token != null && (typeof expo_push_token !== "string" || !/^Expo(nent)?PushToken\[.+\]$/.test(expo_push_token))) {
      return reply.code(400).send({ error: "expo_push_token is not an Expo push token" });
    }
    if (wallet != null && !isAddress(wallet)) return reply.code(400).send({ error: "wallet is not a Solana address" });
    store.register(device_id, (expo_push_token as string) ?? null, (wallet as string) ?? null, new Date().toISOString());
    return { ok: true };
  });
  app.post("/v1/push/mute", async (req, reply) => {
    const { device_id, building_id } = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(device_id) || !buildingOk(building_id)) return reply.code(400).send({ error: "device_id and building_id are required" });
    store.mute(device_id, building_id);
    return { ok: true };
  });
  // "Send a test alert": a labelled fallback so a judge can always reach the sell sheet without a market event.
  app.post("/v1/push/test", async (req, reply) => {
    const { device_id, building_id, symbol } = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(device_id)) return reply.code(400).send({ error: "device_id is required" });
    const target = buildingOk(building_id) ? building_id : store.watched(device_id)[0];
    if (!target) return reply.code(400).send({ error: "Watch a building first, then send a test alert." });
    try {
      return await pusher.test(device_id, {
        building_id: target,
        symbol: typeof symbol === "string" ? symbol.slice(0, 16) : null,
        liquidity_change_pct: -62,
        window_min: 4,
        ts: new Date().toISOString(),
      });
    } catch (e) {
      if (e instanceof Error && e.message === "no_push_token") return reply.code(409).send({ error: "Turn on notifications first." });
      return fail(reply, e);
    }
  });

  // ---- Exit timings: opened_at / signed_at from the app, for measured alert-to-exit ----
  app.post("/v1/exit/timing", async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!deviceOk(b.device_id) || typeof b.alert_id !== "string") return reply.code(400).send({ error: "device_id and alert_id are required" });
    const iso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
    const t = store.updateTiming(b.alert_id, b.device_id, {
      building_id: typeof b.building_id === "string" ? b.building_id : undefined,
      opened_at: iso(b.opened_at),
      signed_at: iso(b.signed_at),
      signature: typeof b.signature === "string" ? b.signature : null,
    });
    return { ok: true, timing: t };
  });
  app.get("/v1/stats/usage", async () => ({ generated_at: new Date().toISOString(), ...usageStats(store.state()) }));

  // ---- Devnet flag ----
  app.post("/v1/flag/tx", async (req, reply) => {
    const { wallet, building_id } = (req.body ?? {}) as Record<string, unknown>;
    if (!buildingOk(building_id)) return reply.code(400).send({ error: "building_id is required" });
    try {
      return await flag.build(wallet as string, building_id);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post("/v1/flag/submit", async (req, reply) => {
    const { request_id, signed_transaction } = (req.body ?? {}) as Record<string, unknown>;
    try {
      const out = await flag.submit(String(request_id ?? ""), String(signed_transaction ?? ""));
      const test = req.headers["x-ltc-smoke"] === "1";
      if (out.status !== "failed") store.addFlag({ wallet: out.wallet, building_id: out.building_id, signature: out.signature, at: new Date().toISOString(), ...(test ? { test } : {}) });
      return out;
    } catch (e) {
      return fail(reply, e);
    }
  });

  // ---- Jupiter swap (mainnet) ----
  app.post("/v1/swap/order", async (req, reply) => {
    try {
      return await swap.order((req.body ?? {}) as never);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post("/v1/swap/execute", async (req, reply) => {
    const { signed_transaction, request_id } = (req.body ?? {}) as Record<string, unknown>;
    try {
      return await swap.execute(signed_transaction as string, request_id as string);
    } catch (e) {
      return fail(reply, e);
    }
  });

  // ---- Your Block: holdings + PnL (CoinGecko), watched buildings, Seeker ID + Genesis badge ----
  const block = createBlock({
    cg,
    buildings: opts.buildings ?? (async () => []),
    watched: (d) => store.watched(d),
    seeker: createSeekerLookup(mainnetUrl || "https://api.mainnet-beta.solana.com", log),
    now: () => Date.now(),
    log,
  });
  const blockRoute = async (wallet: string | undefined, deviceId: unknown, reply: FastifyReply) => {
    if (wallet != null && !isAddress(wallet)) return reply.code(400).send({ error: "wallet is not a Solana address" });
    if (deviceId != null && !deviceOk(deviceId)) return reply.code(400).send({ error: "bad device_id" });
    if (!wallet && !deviceId) return reply.code(400).send({ error: "Give a wallet or a device_id" });
    return block.get({ wallet: wallet ?? null, deviceId: (deviceId as string) ?? null });
  };
  // With a wallet: holdings + watched. Without (judges before connecting): watched only.
  app.get("/v1/block/:wallet", async (req, reply) =>
    blockRoute((req.params as { wallet: string }).wallet, (req.query as { device_id?: string }).device_id, reply),
  );
  app.get("/v1/block", async (req, reply) => blockRoute(undefined, (req.query as { device_id?: string }).device_id, reply));

  log(`ready · flag fee payer ${feePayer.address} (devnet)`);
  return { store, pusher, block };
}

async function topUpFeePayer(rpc: ReturnType<typeof createSolanaRpc<ReturnType<typeof devnetUrl>>>, payer: KeyPairSigner, log: (m: string) => void) {
  try {
    const { value } = await rpc.getBalance(payer.address).send();
    log(`flag fee payer balance: ${Number(value) / 1e9} devnet SOL`);
    if (value < 200_000_000n) {
      await rpc.requestAirdrop(payer.address, lamports(1_000_000_000n)).send();
      log("requested a 1 SOL devnet airdrop for the flag fee payer");
    }
  } catch (e) {
    log(`fee payer top-up failed (fund ${payer.address} on devnet by hand): ${e}`);
  }
}

/** Hook for the relay: every crack becomes a push alert to watchers and holders. */
export function alertOnDetection(pusher: Pusher, block?: Block, symbolFor?: (buildingId: string) => string | null) {
  return (d: unknown) => {
    const c = d as { type?: string } & CrackInput;
    if (c?.type !== "crack") return;
    void pusher
      .crack({ ...c, symbol: c.symbol ?? symbolFor?.(c.building_id) ?? null }, block?.holdersOf(c.building_id))
      .catch(() => {});
  };
}
