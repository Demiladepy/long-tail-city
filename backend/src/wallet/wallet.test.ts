// Seat C backend tests: flag, swap proxy, push and usage numbers. No network.
import assert from "node:assert/strict";
import {
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransaction,
} from "@solana/kit";
import { createFlag, FlagError, FLAG_MEMO_PREFIX } from "./flag.js";
import { createPusher, crackText } from "./push.js";
import { createStore, usageStats } from "./store.js";
import { createSwap, SOL_MINT, SwapError, USDC_MINT } from "./swap.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const BH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 1000n };
const POOL = "solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const decode = (b64: string) => getTransactionDecoder().decode(getBase64Encoder().encode(b64));

async function flagSetup() {
  const feePayer = await generateKeyPairSigner();
  const user = await generateKeyPairSigner();
  const sent: string[] = [];
  let t = 0;
  const flag = createFlag({
    feePayer,
    latestBlockhash: async () => BH,
    send: async (w) => {
      sent.push(w);
      return "5sigFAKE";
    },
    status: async () => (t > 400 ? "finalized" : "confirmed"),
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  });
  return { flag, feePayer, user, sent };
}

async function userSigns(b64: string, user: Awaited<ReturnType<typeof generateKeyPairSigner>>) {
  return getBase64EncodedWireTransaction(await partiallySignTransaction([user.keyPair], decode(b64)));
}

await test("flag: server pays the fee, the user is the only other signer, memo names the building", async () => {
  const { flag, feePayer, user } = await flagSetup();
  const out = await flag.build(user.address, POOL);
  const tx = decode(out.transaction_base64);
  assert.deepEqual(Object.keys(tx.signatures).sort(), [feePayer.address, user.address].sort());
  assert.equal(Object.keys(tx.signatures)[0], feePayer.address); // fee payer first
  assert.equal(out.cluster, "devnet");
  assert.ok(out.memo.startsWith(FLAG_MEMO_PREFIX) && out.memo.includes(POOL));
  assert.ok(Object.values(tx.signatures).every((s) => s == null), "nothing is signed before the user");
});

await test("flag: user-signed tx is co-signed by the server, sent, and finality is measured", async () => {
  const { flag, feePayer, user, sent } = await flagSetup();
  const out = await flag.build(user.address, POOL);
  const res = await flag.submit(out.request_id, await userSigns(out.transaction_base64, user));
  assert.equal(sent.length, 1);
  const tx = decode(sent[0]);
  assert.ok(tx.signatures[feePayer.address] && tx.signatures[user.address]);
  assert.equal(res.status, "finalized");
  assert.equal(res.confirmed_ms, 0);
  assert.ok(res.finalized_ms! > 400);
  assert.ok(res.explorer.includes("cluster=devnet"));
});

await test("flag: a request can be submitted once", async () => {
  const { flag, user } = await flagSetup();
  const out = await flag.build(user.address, POOL);
  const signed = await userSigns(out.transaction_base64, user);
  await flag.submit(out.request_id, signed);
  await assert.rejects(flag.submit(out.request_id, signed), (e: FlagError) => e.status === 404);
});

await test("flag: the server refuses to co-sign a message it did not build", async () => {
  const { flag, user, sent } = await flagSetup();
  const a = await flag.build(user.address, POOL);
  const b = await flag.build(user.address, "solana:9wFFyRfZBsuAha4YcuxcXLKwMxJR43S7fPfQLusDBzvT");
  const signedB = await userSigns(b.transaction_base64, user);
  await assert.rejects(flag.submit(a.request_id, signedB), (e: FlagError) => e.status === 400);
  assert.equal(sent.length, 0);
});

await test("flag: an unfunded sponsor is reported plainly, not as a crash", async () => {
  const feePayer = await generateKeyPairSigner();
  const user = await generateKeyPairSigner();
  const flag = createFlag({
    feePayer,
    latestBlockhash: async () => BH,
    send: async () => {
      throw new Error("Transaction simulation failed: This account may not be used to pay transaction fees");
    },
    status: async () => null,
    now: () => 0,
  });
  const out = await flag.build(user.address, POOL);
  await assert.rejects(flag.submit(out.request_id, await userSigns(out.transaction_base64, user)), (e: FlagError) => e.status === 503);
});

await test("flag: production-mode errors (codes only, no text) are still read", async () => {
  const feePayer = await generateKeyPairSigner();
  const user = await generateKeyPairSigner();
  const codeOnly = (code: number) => {
    const inner = Object.assign(new Error(`Solana error #${code}`), { context: { __code: code } });
    return Object.assign(new Error("Solana error #-32002"), { context: { __code: -32002 }, cause: inner });
  };
  const logs: string[] = [];
  for (const [code, status] of [[7050006, 503], [7050003, 503], [7050005, 503], [7050008, 409], [7050999, 502]] as const) {
    const flag = createFlag({
      feePayer,
      latestBlockhash: async () => BH,
      send: async () => {
        throw codeOnly(code);
      },
      status: async () => null,
      now: () => 0,
      log: (m) => logs.push(m),
    });
    const out = await flag.build(user.address, POOL);
    await assert.rejects(flag.submit(out.request_id, await userSigns(out.transaction_base64, user)), (e: FlagError) => e.status === status);
  }
  assert.ok(logs.some((l) => l.includes("7050999")), "an unknown rejection is logged with its code");
});

await test("flag: unsigned transaction and bad wallet are refused", async () => {
  const { flag, user } = await flagSetup();
  const out = await flag.build(user.address, POOL);
  await assert.rejects(flag.submit(out.request_id, out.transaction_base64), /did not sign/);
  await assert.rejects(flag.build("not-a-wallet", POOL), (e: FlagError) => e.status === 400);
});

// ---- swap ----
const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
function fakeFetch(routes: Record<string, (url: string, init?: RequestInit) => { status?: number; body: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k))!;
    const r = routes[key](url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

await test("swap: order goes to Jupiter V2 with taker and key, and maps the quote for the sheet", async () => {
  const { f, calls } = fakeFetch({
    "/order": () => ({
      body: {
        transaction: "AQID",
        requestId: "req-1",
        inAmount: "1000000",
        outAmount: "5000",
        otherAmountThreshold: "4950",
        inUsdValue: 1.0,
        outUsdValue: 0.99,
        priceImpact: 0.12,
        slippageBps: 50,
        feeBps: 10,
        signatureFeeLamports: 5000,
        prioritizationFeeLamports: 1000,
        rentFeeLamports: 0,
        router: "metis",
      },
    }),
  });
  const swap = createSwap({ fetch: f, apiKey: "k", now: () => 0 });
  const out = await swap.order({ wallet: WALLET, inputMint: USDC_MINT, outputMint: SOL_MINT, amount: "1000000", side: "sell" });
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, "https://api.jup.ag/swap/v2/order");
  assert.equal(u.searchParams.get("taker"), WALLET);
  assert.equal((calls[0].init!.headers as Record<string, string>)["x-api-key"], "k");
  assert.equal(out.request_id, "req-1");
  assert.equal(out.quote.min_out_amount, "4950");
  assert.equal(out.quote.price_impact_pct, 0.12);
  assert.equal(out.quote.network_fee_lamports, 6000);
});

await test("swap: no transaction from Jupiter becomes a plain reason (insufficient funds)", async () => {
  const { f } = fakeFetch({ "/order": () => ({ body: { transaction: "", errorCode: 1, router: "metis" } }) });
  const swap = createSwap({ fetch: f, now: () => 0 });
  await assert.rejects(
    swap.order({ wallet: WALLET, inputMint: USDC_MINT, outputMint: SOL_MINT, amount: 5 }),
    (e: SwapError) => e.status === 422 && /Not enough of this token/.test(e.message),
  );
});

await test("swap: a buy of a Fragile (blocked) building is refused server-side; sells are never blocked", async () => {
  const { f, calls } = fakeFetch({ "/order": () => ({ body: { transaction: "AQID", requestId: "r" } }) });
  const swap = createSwap({ fetch: f, now: () => 0, verdict: async () => "blocked" });
  await assert.rejects(
    swap.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", amount: 1, side: "buy", building_id: POOL }),
    (e: SwapError) => e.status === 403,
  );
  assert.equal(calls.length, 0);
  await swap.order({ wallet: WALLET, inputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", outputMint: SOL_MINT, amount: 1, side: "sell", building_id: POOL });
  assert.equal(calls.length, 1);
});

await test("swap: buy gate is decided by the mints and fails closed (PR #8 review)", async () => {
  const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const OTHER = "8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump";
  const { f, calls } = fakeFetch({ "/order": () => ({ body: { transaction: "AQID", requestId: "r" } }) });
  const verdicts: Record<string, "pass" | "caution" | "blocked" | null> = { "solana:GOOD": "pass", "solana:BAD": "blocked", "solana:UNK": null };
  const mints: Record<string, string> = { "solana:GOOD": OTHER, "solana:BAD": TOKEN, "solana:UNK": OTHER };
  const swap = createSwap({
    fetch: f,
    now: () => 0,
    verdict: async (id) => verdicts[id] ?? null,
    mintOfBuilding: async (id) => mints[id] ?? null,
    buildingForMint: async (m) => (m === TOKEN ? { id: "solana:BAD", token_mint: TOKEN } : null),
  });
  const status = (p: Promise<unknown>) => p.then(() => 200, (e: SwapError) => e.status);
  // No side, no building id: still a buy of TOKEN, found and blocked.
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: TOKEN, amount: 1 })), 403);
  // A Sturdy building's id cannot carry a buy of a different (Fragile) token.
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: USDC_MINT, outputMint: TOKEN, amount: 1, side: "buy", building_id: "solana:GOOD" })), 403);
  // A token not in the city cannot be bought.
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: "So11111111111111111111111111111111111111113", amount: 1 })), 403);
  // Unknown verdict: no buy.
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: OTHER, amount: 1, building_id: "solana:UNK" })), 503);
  assert.equal(calls.length, 0);
  // Passing building, its own token: allowed. Sells of the Fragile token: always allowed.
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: OTHER, amount: 1, building_id: "solana:GOOD" })), 200);
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: TOKEN, outputMint: USDC_MINT, amount: 1 })), 200);
  assert.equal(await status(swap.order({ wallet: WALLET, inputMint: TOKEN, outputMint: SOL_MINT, amount: 1, side: "sell" })), 200);
  // No check wired at all: buys are off, sells still work.
  const bare = createSwap({ fetch: f, now: () => 0 });
  assert.equal(await status(bare.order({ wallet: WALLET, inputMint: SOL_MINT, outputMint: TOKEN, amount: 1 })), 503);
  assert.equal(await status(bare.order({ wallet: WALLET, inputMint: TOKEN, outputMint: SOL_MINT, amount: 1 })), 200);
});

await test("swap: bad inputs never reach Jupiter", async () => {
  const { f, calls } = fakeFetch({});
  const swap = createSwap({ fetch: f, now: () => 0 });
  for (const bad of [
    { wallet: "x", inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1 },
    { wallet: WALLET, inputMint: SOL_MINT, outputMint: SOL_MINT, amount: 1 },
    { wallet: WALLET, inputMint: SOL_MINT, outputMint: USDC_MINT, amount: "-1" },
    { wallet: WALLET, inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1, slippageBps: 9000 },
  ]) await assert.rejects(swap.order(bad), (e: SwapError) => e.status === 400);
  assert.equal(calls.length, 0);
});

await test("swap: execute returns the signature and measured times; an expired quote says so", async () => {
  let t = 0;
  const ok = fakeFetch({ "/execute": () => ((t += 900), { body: { status: "Success", signature: "SIG", slot: 5, outputAmountResult: "4990" } }) });
  const swap = createSwap({ fetch: ok.f, now: () => t, status: async () => "finalized" });
  const res = await swap.execute("signed", "req-1");
  assert.equal(JSON.parse(String(ok.calls[0].init!.body)).signedTransaction, "signed");
  assert.equal(res.signature, "SIG");
  assert.equal(res.landed_ms, 900);
  assert.equal(res.finalized_ms, 900);

  const exp = fakeFetch({ "/execute": () => ({ body: { status: "Failed", code: -2003, error: "quote expired" } }) });
  await assert.rejects(createSwap({ fetch: exp.f, now: () => 0 }).execute("s", "r"), /quote expired\. Review/i);
});

// ---- push + store ----
await test("push: watchers get the alert, muted and token-less devices do not; holders do", async () => {
  const store = createStore(null);
  const now = "2026-12-13T10:00:00Z";
  store.register("dev-watcher-1", "ExponentPushToken[a]", null, now);
  store.register("dev-muted-001", "ExponentPushToken[b]", null, now);
  store.register("dev-notoken-1", null, null, now);
  store.register("dev-holder-01", "ExponentPushToken[c]", WALLET, now);
  for (const d of ["dev-watcher-1", "dev-muted-001", "dev-notoken-1"]) store.watch(d, POOL);
  store.mute("dev-muted-001", POOL);
  const { f, calls } = fakeFetch({ "exp.host": () => ({ body: { data: [] } }) });
  const pusher = createPusher({ store, fetch: f, now: () => new Date(now) });
  const res = await pusher.crack({ building_id: POOL, liquidity_change_pct: -92, window_min: 4, ts: now, symbol: "KITE" }, new Set([WALLET]));
  assert.equal(res.sent, 2);
  const msgs = JSON.parse(String(calls[0].init!.body));
  assert.deepEqual(msgs.map((m: any) => m.to).sort(), ["ExponentPushToken[a]", "ExponentPushToken[c]"]);
  assert.equal(msgs[0].title, "$KITE · liquidity −92% in 4 min");
  assert.equal(msgs[0].channelId, "building-alerts");
  assert.equal(msgs[0].data.action, "exit");
  assert.equal(msgs[0].data.sent_at, new Date(now).toISOString());
});

await test("push: alert text is factual, and test alerts are labelled as tests", () => {
  const real = crackText({ building_id: POOL, liquidity_change_pct: -62, window_min: 4, ts: "", symbol: null }, false);
  const test = crackText({ building_id: POOL, liquidity_change_pct: -62, window_min: 4, ts: "", symbol: "X" }, true);
  for (const s of [real.title, real.body, test.title, test.body]) assert.ok(!/rug|scam|fraud|honeypot|instant/i.test(s), s);
  assert.ok(test.title.startsWith("Test alert"));
  assert.ok(/No market event happened/.test(test.body));
});

await test("usage: alert-to-exit medians come from logged times and exclude test alerts", async () => {
  const store = createStore(null);
  store.register("dev-aaaaaaaa", "ExponentPushToken[a]", null, "2026-12-13T10:00:00Z");
  store.watch("dev-aaaaaaaa", POOL);
  const { f } = fakeFetch({ "exp.host": () => ({ body: {} }) });
  const pusher = createPusher({ store, fetch: f, now: () => new Date("2026-12-13T10:00:00Z") });
  const real = await pusher.crack({ building_id: POOL, liquidity_change_pct: -60, window_min: 3, ts: "" });
  await pusher.test("dev-aaaaaaaa", { building_id: POOL, liquidity_change_pct: -62, window_min: 4, ts: "" });
  store.updateTiming(real.alert_id!, "dev-aaaaaaaa", { opened_at: "2026-12-13T10:00:05Z", signed_at: "2026-12-13T10:00:21Z" });
  const s = usageStats(store.state());
  assert.equal(s.alerts_sent, 1);
  assert.equal(s.test_alerts, 1);
  assert.equal(s.median_alert_to_open_s, 5);
  assert.equal(s.median_alert_to_exit_s, 21);
});

await test("usage: our own smoke runs are not counted as users", async () => {
  const store = createStore(null);
  store.register("dev-realuser1", "ExponentPushToken[a]", null, "");
  store.watch("dev-realuser1", POOL);
  store.register("smoke-device-1", "ExponentPushToken[smoke-not-real]", null, "");
  store.watch("smoke-device-1", POOL);
  store.addFlag({ wallet: "W1", building_id: POOL, signature: "S1", at: "" });
  store.addFlag({ wallet: "W2", building_id: POOL, signature: "S2", at: "", test: true });
  const s = usageStats(store.state());
  assert.equal(s.devices, 1);
  assert.equal(s.devices_with_push, 1);
  assert.equal(s.watches, 1);
  assert.equal(s.flags_planted, 1);
});

await test("watch: capped per device, and watching again un-mutes", () => {
  const store = createStore(null);
  store.register("dev-cap-0001", "ExponentPushToken[a]", null, "");
  store.watch("dev-cap-0001", POOL);
  store.mute("dev-cap-0001", POOL);
  store.watch("dev-cap-0001", POOL);
  assert.deepEqual(store.device("dev-cap-0001")!.muted, []);
  for (let i = 0; i < 49; i++) store.watch("dev-cap-0001", `solana:pool${i}`);
  assert.throws(() => store.watch("dev-cap-0001", "solana:one-too-many"), /watch_limit/);
});

console.log(`\n${passed} wallet tests passed`);
