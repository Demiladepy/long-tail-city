# Long Tail City backend. Build from the repo root: docker build -t ltc-api .
# The server reads docs/mocks (served, marked "mock", until a CoinGecko key is set)
# and keeps its state in backend/data (mount a volume there).
FROM node:22-slim AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app/backend
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY backend/package.json ./
COPY backend/assets ./assets
COPY docs/mocks /app/docs/mocks
RUN mkdir -p data
EXPOSE 3000
CMD ["node", "dist/index.js"]
