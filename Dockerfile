FROM node:20-slim

# bubblewrap + util-linux give Doppel real process isolation (no network, read-only root) on Linux.
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    bubblewrap \
    ca-certificates \
    curl \
    procps \
    python3 \
    util-linux \
    wget \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY bin ./bin
COPY integrations ./integrations

ENV PORT=8080 \
    HOST=0.0.0.0 \
    DOPPEL_SANDBOX_ROOT=/tmp/doppel-sandbox \
    NODE_ENV=production
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s CMD curl -fs http://localhost:8080/healthz || exit 1

CMD ["node", "src/server.js"]
