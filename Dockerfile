# Panko — single image: server (API, sync, SSE, import, MCP) + built web app (AR §16).
#   docker build -t panko-server .

# --- web (web/'s own workspace, with @panko/core alongside in case the web links it via file:) ---
FROM node:22-bookworm-slim AS web
# the release version shown in the web app's About (the image workflow passes the tag's X.Y.Z)
ARG PANKO_VERSION=dev
ENV VITE_PANKO_VERSION=$PANKO_VERSION
COPY --from=oven/bun:1.2.23 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY core core
COPY shared shared
COPY web web
WORKDIR /src/web
RUN bun install --frozen-lockfile \
 && cd apps/web \
 && node /src/web/node_modules/typescript/bin/tsc -p . --noEmit \
 && node /src/web/node_modules/vite/bin/vite.js build

# --- server dependencies (root workspace: core + server) ---
FROM oven/bun:1.2.23-debian AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY core/package.json core/package.json
COPY server/package.json server/package.json
RUN bun install --frozen-lockfile --production \
 && cd server && bun -e "const s = require('sharp'); console.log('sharp', s.versions.sharp, 'libvips', s.versions.vips)"

# --- runtime ---
FROM oven/bun:1.2.23-debian
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PANKO_DATA_DIR=/data PORT=8080 WEB_DIST_DIR=/app/web
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json bun.lock ./
COPY core core
COPY shared shared
COPY server/package.json server/package.json
COPY server/src server/src
COPY --from=web /src/web/apps/web/dist /app/web
RUN mkdir -p /data && chown bun:bun /data
VOLUME /data
EXPOSE 8080
USER bun
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD bun -e "fetch('http://localhost:8080/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bun", "server/src/index.ts"]
