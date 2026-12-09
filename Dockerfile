# Riad Chat — Production Dockerfile
# Builds the React frontend once, then runs the Express server (frontend + API + WebSocket).

FROM node:22-alpine AS build

WORKDIR /app

# Install all dependencies (including dev, needed for the build)
COPY package.json bun.lock ./
RUN npm install

# Copy source and build the frontend
COPY . .
RUN npm run build

# Production image
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Install production dependencies only
COPY package.json bun.lock ./
RUN npm install --omit=dev

# Copy built frontend and server code
COPY --from=build /app/dist ./dist
COPY server.ts ./
COPY server ./server
COPY migrations ./migrations
COPY src/types.ts ./src/types.ts
COPY public ./public
COPY index.html ./
COPY vite.config.ts ./
COPY tsconfig.json ./

# Persistent data directory (mounted as a volume in docker-compose)
RUN mkdir -p /app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- http://localhost:3000/api/health || exit 1

CMD ["npm", "start"]
