import { palette } from './colors';

export const attribution = {
  text: 'Powered by CoinGecko API',
  url: 'https://www.coingecko.com/en/api',
  minFontSize: 10,
  plaque: {
    background: palette.streetSlate,
    border: palette.concrete,
  },
} as const;
