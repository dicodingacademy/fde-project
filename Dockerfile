# syntax=docker/dockerfile:1
# Image produksi aplikasi FDE UMKM (NestJS + Eta SSR).
#   docker build -t fde-umkm .
#   docker compose up -d --build app      (lihat docker-compose.yml)

ARG NODE_VERSION=22-alpine

# ── 1. Dependensi lengkap (untuk kompilasi) ────────────────────────────────
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ── 2. Kompilasi TypeScript → dist/ ───────────────────────────────────────
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ── 3. Dependensi produksi saja ──────────────────────────────────────────
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ── 4. Runtime ────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
# Berkas milik root & read-only bagi proses aplikasi (user `node`).
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY views ./views
COPY public ./public
COPY drizzle ./drizzle
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint

# Folder unggahan (foto banner) harus bisa ditulis user `node`; di compose dipasang sebagai volume.
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
ENTRYPOINT ["entrypoint"]
CMD ["node", "dist/main.js"]
