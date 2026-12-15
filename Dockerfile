# syntax=docker/dockerfile:1.7
# Build context MUST be the repo root (Railway: leave Root Directory empty,
# or set it to the repo root — NOT apps/server).
FROM node:22-alpine
WORKDIR /app

# Install workspace dependencies first (layer cache). Dev deps included so
# `tsc` is available for the build below.
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY packages/data/package.json packages/data/package.json
COPY packages/protocol/package.json packages/protocol/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

# Full source (node_modules/dist excluded via .dockerignore), then build
# core -> data -> protocol -> server via the root build script.
COPY . .
RUN npm run build && test -f apps/server/dist/main.js

ENV NODE_ENV=production
EXPOSE 8787
CMD ["sh", "-c", "HOST=0.0.0.0 node apps/server/dist/main.js"]
