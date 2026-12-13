// Seeker ID (.skr) and Seeker Genesis Token, with Solana Mobile's own packages.
// Server-side on purpose: getSkrDomains needs getProgramAccounts, which public RPCs often refuse.
import { type Address, createSolanaRpc } from "@solana/kit";
import { getPrimarySkrDomain, getSkrDomains } from "@solana-mobile/skr-domain";
import { getSeekerGenesisTokens } from "@solana-mobile/skr-genesis-token";
import type { SeekerIdentity } from "./block.js";

export function createSeekerLookup(rpcUrl: string, log: (m: string) => void = () => {}) {
  const rpc = createSolanaRpc(rpcUrl);
  return async function seeker(wallet: string): Promise<SeekerIdentity> {
    const owner = wallet as Address;
    const [primary, sgt] = await Promise.all([
      getPrimarySkrDomain(rpc, owner).catch((e) => {
        log(`primary .skr lookup failed: ${e}`);
        return null;
      }),
      getSeekerGenesisTokens(rpc, owner).catch((e) => {
        log(`genesis token lookup failed: ${e}`);
        return [];
      }),
    ]);
    let name = primary;
    let source: SeekerIdentity["name_source"] = primary ? "primary" : null;
    if (!name) {
      // Solana Mobile's recommended fallback. Needs getProgramAccounts; skipped quietly if the RPC refuses.
      const owned = await getSkrDomains(rpc, owner).catch(() => [] as string[]);
      if (owned[0]) {
        name = owned[0];
        source = "owned";
      }
    }
    return { name, name_source: source, genesis: sgt.length > 0, genesis_mint: sgt[0]?.mint ?? null };
  };
}
