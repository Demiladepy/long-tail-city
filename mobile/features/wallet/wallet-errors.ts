import { ApiError } from './wallet-api'

/** Plain words for wallet and backend failures. Seeker Connect errors carry a `code`. */
export function walletErrorMessage(e: unknown): string {
  const code = (e as { code?: string } | null)?.code
  switch (code) {
    case 'no-wallet-found':
      return 'No Solana wallet app found on this phone. Install one (on Seeker it is built in), then try again.'
    case 'authorization-declined':
      return 'The wallet did not connect. Nothing was signed.'
    case 'request-declined':
    case 'cancelled':
      return 'You declined in the wallet. Nothing was signed or sent.'
    case 'session-closed':
    case 'association-failed':
    case 'no-activity':
      return 'The wallet closed before finishing. Try again.'
  }
  if (e instanceof ApiError) return e.message
  if (e instanceof Error && e.message) return e.message
  return 'Something went wrong. Try again.'
}

export function wasDeclined(e: unknown) {
  const code = (e as { code?: string } | null)?.code
  return code === 'request-declined' || code === 'cancelled' || code === 'authorization-declined'
}
