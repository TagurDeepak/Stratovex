FROM node:24.16.0-bookworm AS build
WORKDIR /srv
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ARG PUBLIC_HOST
RUN test -n "$PUBLIC_HOST" && npm ci && npm run exchange:build && NEXT_PUBLIC_MARKET_SOCKET=wss://$PUBLIC_HOST/v1/markets/stream npm run build && npm prune --omit=dev

FROM node:24.16.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 STRATEGY_PYTHON=python3
COPY --from=build /srv /srv
WORKDIR /srv/apps/api
USER node
CMD ["node","dist/main.js"]
