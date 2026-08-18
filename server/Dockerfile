# syntax=docker/dockerfile:1

# ---- build ----------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /build

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
RUN npm ci

COPY shared shared
COPY server server
RUN npm run build -w @locshare/server \
    && npm prune --omit=dev

# ---- runtime --------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Run unprivileged. /data is the only writable path the relay needs.
RUN useradd --system --uid 10001 --home /app relay \
    && mkdir -p /data && chown relay:relay /data

COPY --from=build --chown=root:root /build/node_modules ./node_modules
COPY --from=build --chown=root:root /build/server/dist ./dist
COPY --from=build --chown=root:root /build/server/package.json ./package.json

# tsc rewrites nothing at the require level, so the workspace symlink (which
# points at TypeScript sources) is replaced by a shim onto the compiled output.
RUN rm -rf node_modules/@locshare/protocol \
    && mkdir -p node_modules/@locshare/protocol \
    && printf '%s\n' \
       '{"name":"@locshare/protocol","version":"0.1.0","main":"index.js","exports":{".":"./index.js","./node":"./node.js"}}' \
       > node_modules/@locshare/protocol/package.json \
    && echo "module.exports = require('../../../dist/shared/src/index.js');" \
       > node_modules/@locshare/protocol/index.js \
    && echo "module.exports = require('../../../dist/shared/src/crypto/nodeSodium.js');" \
       > node_modules/@locshare/protocol/node.js

USER relay
VOLUME ["/data"]
EXPOSE 8443

ENV DATA_DIR=/data \
    PORT=8443 \
    HOST=0.0.0.0 \
    LOG_LEVEL=warn

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "const p=process.env.PORT||8443;const m=process.env.TLS_CERT_FILE?'https':'http';require(m).get({host:'127.0.0.1',port:p,path:'/health',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "dist/server/src/index.js"]
