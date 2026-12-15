// Manual smoke test against a running server: `npx tsx src/wallet/smoke.ts [baseUrl]`.
import { generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, partiallySignTransaction } from "@solana/kit";
const base = process.argv[2] ?? "http://localhost:3000";
const POOL = "solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const post = async (p: string, b: unknown, method = "POST") => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-ltc-smoke": "1" }, body: JSON.stringify(b) });
  return [r.status, await r.json()] as const;
};
const user = await generateKeyPairSigner();
const [s1, built] = await post("/v1/flag/tx", { wallet: user.address, building_id: POOL });
console.log("flag/tx", s1, built.memo ?? built);
if (s1 === 200) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(built.transaction_base64));
  const signed = getBase64EncodedWireTransaction(await partiallySignTransaction([user.keyPair], tx));
  console.log("flag/submit", ...(await post("/v1/flag/submit", { request_id: built.request_id, signed_transaction: signed })));
}
const dev = "smoke-device-" + Date.now();
console.log("watch", ...(await post("/v1/watch", { device_id: dev, building_id: POOL })));
console.log("watch list", await (await fetch(`${base}/v1/watch/${dev}`)).json());
console.log("test alert w/o token", ...(await post("/v1/push/test", { device_id: dev })));
console.log("register", ...(await post("/v1/push/register", { device_id: dev, expo_push_token: "ExponentPushToken[smoke-not-real]" })));
console.log("swap/order (no key, empty wallet)", ...(await post("/v1/swap/order", { wallet: user.address, inputMint: "So11111111111111111111111111111111111111112", outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "10000000", side: "sell" })));
console.log("usage", await (await fetch(`${base}/v1/stats/usage`)).json());
