# Known limits

What the city does not show, or cannot know. Kept here so nobody has to find out the hard way.

## Pools we hide

CoinGecko lists every pool on chain, including pools with made-up numbers. `backend/src/city/sanity.ts` hides a pool from the snapshot and the stream when:

| Rule | Hidden when |
|---|---|
| `liquidity_cap` | liquidity is over $100M |
| `mcap_cap` | market cap is over $1T |
| `mcap_to_liquidity` | market cap is more than 1,000 times the liquidity |
| `deep_but_no_trades` | liquidity is $10M or more with no trades in 5 minutes |
| `own_supply_pool` | liquidity is $1M or more and at least 90% of the token's market cap |

These are limits on the numbers, not verdicts on a token. A missing number never triggers a rule. A real pool can be hidden by mistake, for example one with more than $100M of liquidity. The server logs how many pools each rule hides, as counts only.

## Districts

- **Downtown** is the most traded Solana pools with over $50k of liquidity: up to 160 pools, then one building per token. The list refreshes every 15 minutes and its numbers every 2. It is not a list of every large token.
- **Stock District** is whatever CoinGecko tags as tokenized stocks. Some symbols there are not the listed company.
- **New Town** is the pools our relay polls, so it is a sample of new launches.

## Data

- A collapse is detected from pool data we poll, so it can be recorded later than it happened on chain.
- `tx` on a gravestone is empty when the removal transaction was not found. Falls recorded before that lookup was fixed on 15 Dec 2026 have none.
- Life expectancy is a statistic about past pools with its sample size shown. It does not predict what one pool will do.
