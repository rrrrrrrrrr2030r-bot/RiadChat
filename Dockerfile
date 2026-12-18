# Riad Chat — Production Dockerfile (Railway / Docker)
# Build with Bun (matches bun.lock), run with Node + tsx (as tested).
# Uses Debian slim (glibc) instead of Alpine: Vite/Tailwind native binaries
# (esbuild, oxide, rolldown) are published for glibc and fail on musl.

# ---------- Build stage ----------
FROM node:22-bookworm-slim AS build

# Bun binary for a deterministic frozen install from bun.lock
COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build

# ---------- Runtime stage ----------
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server.ts ./
COPY server ./server
COPY migrations ./migrations
COPY src/types.ts ./src/types.ts
COPY src/games ./src/games
COPY src/utils/searchText.ts ./src/utils/searchText.ts
COPY src/utils/stateDelta.ts ./src/utils/stateDelta.ts
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npm", "start"]
