// "Plant your flag" on devnet: the free sign flow for judges with an empty wallet (D6).
// The server pays the devnet fee, so a Fake Wallet with 0 SOL can complete it.
// The user signs a memo; the server only co-signs message bytes it built itself.
import { randomUUID } from "node:crypto";
import {
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  type Address,
  type KeyPairSigner,
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getAddMemoInstruction } from "@solana-program/memo";

export const FLAG_MEMO_PREFIX = "Planted on Long Tail City";
const PENDING_TTL_MS = 120_000;

export type Blockhash = { blockhash: string; lastValidBlockHeight: bigint };

export type FlagDeps = {
  feePayer: KeyPairSigner;
  latestBlockhash: () => Promise<Blockhash>;
  /** Sends a base64 wire transaction; resolves with its signature. */
  send: (wireBase64: string) => Promise<string>;
  /** Current status of a signature, or null if not seen yet. */
  status: (signature: string) => Promise<"processed" | "confirmed" | "finalized" | "failed" | null>;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
};

// In production @solana/kit drops readable messages and keeps only codes, so match codes too.
const SPONSOR_OUT_CODES = new Set([
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
]);

type Pending = { messageBytes: Uint8Array; wallet: string; building_id: string; created: number };

export function isAddress(s: unknown): s is string {
  if (typeof s !== "string") return false;
  try {
    address(s);
    return true;
  } catch {
    return false;
  }
}

export function flagMemo(buildingId: string) {
  // Building ids are ours ("solana:<pool>"), but cap the length anyway.
  return `${FLAG_MEMO_PREFIX} · ${buildingId.slice(0, 80)}`;
}

export function createFlag(deps: FlagDeps) {
  const pending = new Map<string, Pending>();
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  function prune() {
    const cutoff = deps.now() - PENDING_TTL_MS;
    for (const [id, p] of pending) if (p.created < cutoff) pending.delete(id);
  }

  return {
    feePayer: deps.feePayer.address,

    async build(wallet: string, buildingId: string) {
      if (!isAddress(wallet)) throw new FlagError(400, "wallet is not a Solana address");
      if (typeof buildingId !== "string" || !buildingId) throw new FlagError(400, "building_id is required");
      prune();
      const user = createNoopSigner(wallet as Address);
      const { blockhash, lastValidBlockHeight } = await deps.latestBlockhash();
      const tx = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayer(deps.feePayer.address, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as never, lastValidBlockHeight }, m),
        (m) => appendTransactionMessageInstruction(getAddMemoInstruction({ memo: flagMemo(buildingId), signers: [user] }), m),
        compileTransaction,
      );
      const requestId = randomUUID();
      pending.set(requestId, {
        messageBytes: new Uint8Array(tx.messageBytes),
        wallet,
        building_id: buildingId,
        created: deps.now(),
      });
      return {
        request_id: requestId,
        transaction_base64: getBase64EncodedWireTransaction(tx),
        cluster: "devnet" as const,
        memo: flagMemo(buildingId),
        fee_payer: deps.feePayer.address,
      };
    },

    async submit(requestId: string, signedBase64: string) {
      const p = pending.get(requestId);
      if (!p) throw new FlagError(404, "Unknown or expired request. Build the flag transaction again.");
      let tx;
      try {
        tx = getTransactionDecoder().decode(getBase64Encoder().encode(signedBase64));
      } catch {
        throw new FlagError(400, "signed_transaction is not a valid transaction");
      }
      if (!sameBytes(new Uint8Array(tx.messageBytes), p.messageBytes)) {
        throw new FlagError(400, "The signed transaction does not match the one we built.");
      }
      if (!tx.signatures[p.wallet as Address]) throw new FlagError(400, "The wallet did not sign.");
      pending.delete(requestId);

      const signed = await partiallySignTransaction([deps.feePayer.keyPair], tx);
      const start = deps.now();
      let signature: string;
      try {
        signature = await deps.send(getBase64EncodedWireTransaction(signed));
      } catch (e) {
        // @solana/kit puts the RPC's reason on `cause` ("Transaction simulation failed" is the outer message).
        let msg = "";
        const codes = new Set<unknown>();
        for (let x: any = e; x; x = x.cause) {
          msg += ` ${x.message ?? x}`;
          if (x.context?.__code != null) codes.add(x.context.__code);
        }
        if ([...codes].some((c) => SPONSOR_OUT_CODES.has(c as never)) || /pay transaction fees|insufficient (funds|lamports)|AccountNotFound/i.test(msg)) {
          deps.log?.(`flag sponsor ${deps.feePayer.address} needs devnet SOL`);
          throw new FlagError(503, "The flag sponsor is out of devnet SOL. We have been told; try again shortly.");
        }
        if (codes.has(SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND) || /blockhash not found|expired/i.test(msg)) {
          throw new FlagError(409, "This flag took too long to sign. Plant it again.");
        }
        deps.log?.(`flag submit rejected by devnet: codes ${[...codes].join(",") || "none"};${msg.slice(0, 300)}`);
        throw new FlagError(502, "Devnet did not accept the flag. Try again.");
      }
      const expected = getSignatureFromTransaction(signed);

      // Measure, don't claim: report what we actually observed from submit.
      let confirmedMs: number | null = null;
      let finalizedMs: number | null = null;
      let failed = false;
      while (deps.now() - start < 30_000) {
        const s = await deps.status(signature);
        if (s === "failed") {
          failed = true;
          break;
        }
        if ((s === "confirmed" || s === "finalized") && confirmedMs == null) confirmedMs = deps.now() - start;
        if (s === "finalized") {
          finalizedMs = deps.now() - start;
          break;
        }
        await sleep(200);
      }
      return {
        signature: signature || expected,
        status: failed ? "failed" : finalizedMs != null ? "finalized" : confirmedMs != null ? "confirmed" : "submitted",
        confirmed_ms: confirmedMs,
        finalized_ms: finalizedMs,
        cluster: "devnet" as const,
        explorer: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
        wallet: p.wallet,
        building_id: p.building_id,
      };
    },
  };
}

export class FlagError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
