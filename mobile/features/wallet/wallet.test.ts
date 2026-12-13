import { describe, expect, it, vi } from 'vitest'
import { ApiError, createWalletApi } from './wallet-api'
import { walletErrorMessage } from './wallet-errors'
import { formatMs, fromBaseUnits, percentOf, poolOf, secondsBetween, toBaseUnits } from './wallet-format'

describe('amounts', () => {
  it('converts base units exactly, without floating point', () => {
    expect(fromBaseUnits('1234500', 6)).toBe('1.2345')
    expect(fromBaseUnits('5', 9, 9)).toBe('0.000000005')
    expect(fromBaseUnits('123456789012345678901', 6)).toBe('123,456,789,012,345.678901')
    expect(fromBaseUnits('0', 6)).toBe('0')
    expect(fromBaseUnits('abc', 6)).toBe('0')
  })
  it('parses user amounts and rejects too many decimals or zero', () => {
    expect(toBaseUnits('0.05', 9)).toBe('50000000')
    expect(toBaseUnits('1', 6)).toBe('1000000')
    expect(toBaseUnits('.5', 2)).toBe('50')
    expect(toBaseUnits('0.0000000001', 9)).toBeNull()
    expect(toBaseUnits('0', 9)).toBeNull()
    expect(toBaseUnits('-1', 9)).toBeNull()
    expect(toBaseUnits('1e3', 9)).toBeNull()
  })
  it('takes a share of a balance, rounding down so we never sell more than held', () => {
    expect(percentOf('1001', 50)).toBe('500')
    expect(percentOf('1001', 100)).toBe('1001')
    expect(percentOf('3', 25)).toBe('0')
  })
})

describe('times and ids', () => {
  it('says "not observed" instead of guessing', () => {
    expect(formatMs(null)).toBe('not observed')
    expect(formatMs(420)).toBe('0.42 s')
    expect(formatMs(3100)).toBe('3.1 s')
  })
  it('measures alert to exit from the server sent_at', () => {
    expect(secondsBetween('2026-12-13T10:00:00Z', new Date('2026-12-13T10:00:21Z'))).toBe(21)
    expect(secondsBetween(undefined, new Date())).toBeNull()
  })
  it('pool from building id', () => {
    expect(poolOf('solana:ABC')).toBe('ABC')
  })
})

describe('wallet api client', () => {
  it('posts JSON to our backend and returns the body', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, building_ids: ['solana:X'] }), { status: 200 }),
    )
    const api = createWalletApi('https://api.example', fetchMock as unknown as typeof fetch)
    const res = await api.watch('dev-1234567890', 'solana:X')
    expect(res.building_ids).toEqual(['solana:X'])
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example/v1/watch')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ device_id: 'dev-1234567890', building_id: 'solana:X' })
  })
  it('turns server errors into ApiError with the server message', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'Not enough of this token in your wallet.', code: 1 }), { status: 422 }),
    )
    const api = createWalletApi('https://api.example', fetchMock as unknown as typeof fetch)
    const err = await api
      .swapOrder({ wallet: 'w', inputMint: 'a', outputMint: 'b', amount: '1', side: 'sell' })
      .catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(walletErrorMessage(err)).toBe('Not enough of this token in your wallet.')
  })
  it('explains demo mode and network failures plainly', async () => {
    await expect(createWalletApi(undefined).watched('d')).rejects.toThrow(/demo mode/)
    const down = vi.fn(async () => {
      throw new TypeError('Network request failed')
    })
    await expect(createWalletApi('https://x', down as unknown as typeof fetch).watched('d')).rejects.toThrow(
      /No connection/,
    )
  })
})

describe('wallet errors', () => {
  it('maps Seeker Connect codes to plain words, and a decline never claims anything was sent', () => {
    expect(walletErrorMessage({ code: 'request-declined' })).toMatch(/Nothing was signed or sent/)
    expect(walletErrorMessage({ code: 'no-wallet-found' })).toMatch(/No Solana wallet app/)
  })
})

describe('your block', async () => {
  const { blockSign } = await import('./use-block')
  const mock = (await import('@mocks/block.json')).default
  it('the sign shows the Seeker ID, else a short address, else "Your block"', () => {
    expect(
      blockSign({
        wallet: 'ABCDEFGHJKLMNPQRSTUV',
        seeker: { name: 'alice.skr', name_source: 'primary', genesis: true, genesis_mint: null },
      }),
    ).toBe('alice.skr')
    expect(blockSign({ wallet: 'ABCDEFGHJKLMNPQRSTUV', seeker: null })).toBe('ABCD…STUV')
    expect(blockSign({ wallet: null, seeker: null })).toBe('Your block')
  })
  it('the contract mock carries attribution, Seeker identity, holdings and watched', () => {
    expect(mock.attribution).toBe('Powered by CoinGecko API')
    expect(mock.seeker.genesis).toBe(true)
    expect(mock.holdings.every((h) => h.held === true)).toBe(true)
    expect(mock.watched.every((w) => w.held === false)).toBe(true)
  })
})
