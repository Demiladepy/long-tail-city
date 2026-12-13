// Client for Seat C's backend endpoints (backend/src/wallet). No keys on the device.
import { API_URL } from '@/features/city/city-data'

export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string | number | null = null,
  ) {
    super(message)
  }
}

export interface FlagTx {
  request_id: string
  transaction_base64: string
  cluster: 'devnet'
  memo: string
  fee_payer: string
}

export interface FlagResult {
  signature: string
  status: 'finalized' | 'confirmed' | 'submitted' | 'failed'
  confirmed_ms: number | null
  finalized_ms: number | null
  explorer: string
}

export interface Quote {
  side: 'buy' | 'sell' | null
  building_id: string | null
  input_mint: string
  output_mint: string
  in_amount: string
  out_amount: string
  min_out_amount: string | null
  in_usd: number | null
  out_usd: number | null
  price_impact_pct: number | null
  slippage_bps: number | null
  fee_bps: number | null
  network_fee_lamports: number
  router: string | null
  gasless: boolean
  expire_at: string | null
}

export interface SwapOrder {
  transaction_base64: string
  request_id: string
  quote: Quote
}

export interface SwapResult {
  signature: string
  status: 'success'
  landed_ms: number
  finalized_ms: number | null
  in_amount: string | null
  out_amount: string | null
  explorer: string
}

export interface OrderInput {
  wallet: string
  inputMint: string
  outputMint: string
  amount: string
  side: 'buy' | 'sell'
  building_id?: string
  slippageBps?: number
}

type Fetch = typeof fetch

export function createWalletApi(base: string | undefined = API_URL, fetchImpl: Fetch = fetch) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!base) throw new ApiError(0, 'The app is in demo mode: no backend is set (EXPO_PUBLIC_API_URL).')
    let res: Response
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: body
          ? { 'content-type': 'application/json', accept: 'application/json' }
          : { accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new ApiError(0, 'No connection. Check your network and try again.')
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok)
      throw new ApiError(
        res.status,
        String(json.error ?? `Request failed (${res.status})`),
        (json.code as never) ?? null,
      )
    return json as T
  }

  return {
    flagTx: (wallet: string, building_id: string) => call<FlagTx>('POST', '/v1/flag/tx', { wallet, building_id }),
    flagSubmit: (request_id: string, signed_transaction: string) =>
      call<FlagResult>('POST', '/v1/flag/submit', { request_id, signed_transaction }),

    swapOrder: (input: OrderInput) => call<SwapOrder>('POST', '/v1/swap/order', input),
    swapExecute: (request_id: string, signed_transaction: string) =>
      call<SwapResult>('POST', '/v1/swap/execute', { request_id, signed_transaction }),

    watch: (device_id: string, building_id: string) =>
      call<{ ok: true; building_ids: string[] }>('POST', '/v1/watch', { device_id, building_id }),
    unwatch: (device_id: string, building_id: string) =>
      call<{ ok: true; building_ids: string[] }>('DELETE', '/v1/watch', { device_id, building_id }),
    watched: (device_id: string) =>
      call<{ building_ids: string[] }>('GET', `/v1/watch/${encodeURIComponent(device_id)}`),

    pushRegister: (device_id: string, expo_push_token: string | null, wallet: string | null) =>
      call<{ ok: true }>('POST', '/v1/push/register', { device_id, expo_push_token, wallet }),
    mute: (device_id: string, building_id: string) =>
      call<{ ok: true }>('POST', '/v1/push/mute', { device_id, building_id }),
    testAlert: (device_id: string, building_id?: string, symbol?: string) =>
      call<{ alert_id: string | null; sent: number }>('POST', '/v1/push/test', { device_id, building_id, symbol }),

    exitTiming: (t: {
      device_id: string
      alert_id: string
      building_id?: string
      opened_at?: string
      signed_at?: string
      signature?: string
    }) => call<{ ok: true }>('POST', '/v1/exit/timing', t),
  }
}

export type WalletApi = ReturnType<typeof createWalletApi>
export const walletApi = createWalletApi()
