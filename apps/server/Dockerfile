# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS base
WORKDIR /app
RUN npm install -g npm@latest

FROM base AS deps
COPY package.json package-lock.json* ./
COPY packages/*/package.json packages/*/
COPY apps/server/package.json apps/server/
RUN npm ci --workspaces --include-workspace-root

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/server/dist ./dist
COPY --from=builder /app/data ./data
EXPOSE 8787
CMD ["node", "dist/main.js"]