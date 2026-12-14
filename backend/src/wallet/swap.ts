// Jupiter Swap API V2 proxy (mainnet). The Jupiter key stays on the server.
// GET  https://api.jup.ag/swap/v2/order   (inputMint, outputMint, amount, taker, slippageBps)
// POST https://api.jup.ag/swap/v2/execute {signedTransaction, requestId}
import { isAddress } from "./flag.js";

export const JUP_BASE = "https://api.jup.ag/swap/v2";
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
/** Mints we treat as money: swapping out of these into a token is a buy. */
const QUOTE_MINTS = new Set([SOL_MINT, USDC_MINT, USDT_MINT]);

export type Side = "buy" | "sell";
export type Verdict = "pass" | "caution" | "blocked";

export type OrderInput = {
  wallet: string;
  inputMint: string;
  outputMint: string;
  amount: string | number; // smallest unit of the input token
  slippageBps?: number;
  side?: Side;
  building_id?: string;
};

export type SwapDeps = {
  fetch: typeof fetch;
  apiKey?: string;
  now: () => number;
  /** Check-card verdict for a building, or null if unknown. Buys of "blocked" buildings are refused. */
  verdict?: (buildingId: string) => Promise<Verdict | null>;
  /** The city building for a token (its deepest pool), or null if the token is not in the city. */
  buildingForMint?: (mint: string) => Promise<{ id: string; token_mint: string } | null>;
  /** The token a building stands for, to stop a buy of one token passing another building's check. */
  mintOfBuilding?: (buildingId: string) => Promise<string | null>;
  /** Mainnet signature status, if a mainnet RPC is configured; used to measure finality. */
  status?: (signature: string) => Promise<"processed" | "confirmed" | "finalized" | "failed" | null>;
  sleep?: (ms: number) => Promise<void>;
};

export class SwapError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string | number,
  ) {
    super(message);
  }
}

// Jupiter's order errorCode, by router family. Plain words for the sell sheet.
export function orderErrorMessage(router: string | undefined, code: number | undefined, fallback?: string) {
  const rfq = router === "jupiterz";
  if (code === 1) return rfq ? "Not enough of this token in your wallet." : "Not enough of this token in your wallet.";
  if (code === 2) return rfq ? "Your wallet needs a token account for this token first." : "Not enough SOL to pay the network fee.";
  if (code === 3) return rfq ? "No route could be built for this amount right now." : "This amount is too small to swap.";
  return fallback || "No route for this swap right now.";
}

export function createSwap(deps: SwapDeps) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const headers = (json: boolean): Record<string, string> => ({
    accept: "application/json",
    ...(json ? { "content-type": "application/json" } : {}),
    ...(deps.apiKey ? { "x-api-key": deps.apiKey } : {}),
  });

  return {
    async order(input: OrderInput) {
      const { wallet, inputMint, outputMint } = input;
      if (!isAddress(wallet)) throw new SwapError(400, "wallet is not a Solana address");
      if (!isAddress(inputMint) || !isAddress(outputMint)) throw new SwapError(400, "inputMint and outputMint must be mint addresses");
      if (inputMint === outputMint) throw new SwapError(400, "inputMint and outputMint are the same");
      const amount = String(input.amount);
      if (!/^[1-9][0-9]{0,30}$/.test(amount)) throw new SwapError(400, "amount must be a positive integer in the token's smallest unit");
      const slippage = input.slippageBps;
      if (slippage != null && (!Number.isInteger(slippage) || slippage < 0 || slippage > 5000)) {
        throw new SwapError(400, "slippageBps must be an integer from 0 to 5000");
      }

      // The gated buy: our rules, enforced server-side too, not only in the app.
      // A buy is decided by the mints (SOL/USDC/USDT in, any other token out), never by `side`,
      // so leaving out `side` or `building_id` cannot skip the check. It fails closed: no live
      // verdict, no buy. Sells and swaps into SOL/USDC are never blocked: the exit always works.
      if (QUOTE_MINTS.has(inputMint) && !QUOTE_MINTS.has(outputMint)) {
        if (!deps.verdict) throw new SwapError(503, "Buying is off until the check card is live.", "no_check");
        let buildingId = input.building_id ?? null;
        if (buildingId && deps.mintOfBuilding) {
          const m = await deps.mintOfBuilding(buildingId).catch(() => null);
          if (m !== outputMint) buildingId = null; // the id given is for another token: find the token's own
        }
        if (!buildingId && deps.buildingForMint) buildingId = (await deps.buildingForMint(outputMint).catch(() => null))?.id ?? null;
        if (!buildingId) throw new SwapError(403, "Buying is only for buildings in the city.", "not_in_city");
        const v = await deps.verdict(buildingId).catch(() => null);
        if (v == null) throw new SwapError(503, "This building could not be checked right now, so buying is off. Try again shortly.", "unchecked");
        if (v === "blocked") throw new SwapError(403, "This building is Fragile under Long Tail City's rules. Buying is off.", "blocked");
      }

      const q = new URLSearchParams({ inputMint, outputMint, amount, taker: wallet });
      if (slippage != null) q.set("slippageBps", String(slippage));
      const res = await deps.fetch(`${JUP_BASE}/order?${q}`, { headers: headers(false) });
      const body = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!res.ok) throw new SwapError(502, body.error || `Jupiter order failed (${res.status})`, body.code);
      if (!body.transaction) {
        throw new SwapError(422, orderErrorMessage(body.router, body.errorCode, body.errorMessage), body.errorCode);
      }
      return {
        transaction_base64: body.transaction as string,
        request_id: body.requestId as string,
        quote: {
          side: input.side ?? null,
          building_id: input.building_id ?? null,
          input_mint: body.inputMint ?? inputMint,
          output_mint: body.outputMint ?? outputMint,
          in_amount: String(body.inAmount ?? amount),
          out_amount: String(body.outAmount ?? "0"),
          min_out_amount: body.otherAmountThreshold != null ? String(body.otherAmountThreshold) : null,
          in_usd: num(body.inUsdValue),
          out_usd: num(body.outUsdValue),
          price_impact_pct: num(body.priceImpact ?? body.priceImpactPct),
          slippage_bps: num(body.slippageBps),
          fee_bps: num(body.feeBps),
          network_fee_lamports:
            (num(body.signatureFeeLamports) ?? 0) + (num(body.prioritizationFeeLamports) ?? 0) + (num(body.rentFeeLamports) ?? 0),
          router: body.router ?? null,
          gasless: Boolean(body.gasless),
          expire_at: body.expireAt ?? null,
          last_valid_block_height: body.lastValidBlockHeight != null ? String(body.lastValidBlockHeight) : null,
        },
      };
    },

    async execute(signedTransaction: string, requestId: string) {
      if (typeof signedTransaction !== "string" || !signedTransaction) throw new SwapError(400, "signed_transaction is required");
      if (typeof requestId !== "string" || !requestId) throw new SwapError(400, "request_id is required");
      const start = deps.now();
      const res = await deps.fetch(`${JUP_BASE}/execute`, {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ signedTransaction, requestId }),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, any>;
      const landedMs = deps.now() - start;
      if (!res.ok || body.status !== "Success") {
        const expired = body.code === -2003 || /expired/i.test(String(body.error ?? ""));
        throw new SwapError(
          res.ok ? 422 : 502,
          expired ? "The quote expired. Review the sell again for a fresh price." : body.error || "The swap did not go through.",
          body.code,
        );
      }
      const signature = body.signature as string;

      // Optional: measure finality on our own mainnet RPC. Never estimated.
      let finalizedMs: number | null = null;
      if (deps.status) {
        while (deps.now() - start < 30_000) {
          const s = await deps.status(signature);
          if (s === "finalized") {
            finalizedMs = deps.now() - start;
            break;
          }
          if (s === "failed") break;
          await sleep(200);
        }
      }
      return {
        signature,
        status: "success" as const,
        slot: body.slot != null ? String(body.slot) : null,
        landed_ms: landedMs,
        finalized_ms: finalizedMs,
        in_amount: body.inputAmountResult ?? body.totalInputAmount ?? null,
        out_amount: body.outputAmountResult ?? body.totalOutputAmount ?? null,
        explorer: `https://solscan.io/tx/${signature}`,
      };
    },
  };
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
