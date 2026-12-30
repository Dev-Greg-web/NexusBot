# ---- Stage 1: Build Frontend ----
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.app.json tsconfig.node.json tsconfig.server.json vite.config.ts index.html ./
COPY apps/backend ./apps/backend
COPY apps/frontend ./apps/frontend
COPY shared ./shared
COPY modules ./modules

RUN npm run build && npm run build:server

# ---- Stage 2: Production Cloud Runtime ----
FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    NEXUS_RUNTIME_MODE=cloud \
    PORT=8787 \
    PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    PYTHONUTF8=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      python3-pip \
      python-is-python3 \
      fonts-dejavu-core \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages \
      reportlab \
      pypdf \
      openpyxl \
      python-pptx \
      python-docx \
      pillow \
      matplotlib

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY modules ./modules
COPY shared ./shared
COPY scripts ./scripts

EXPOSE 8787

CMD ["node", "dist-server/index.mjs"]
