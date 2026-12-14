# syntax=docker/dockerfile:1

ARG NODE_VERSION=22

# ---------------------------------------------------------------------------
# Dependências: a imagem completa já traz python3, make e g++, necessários
# para compilar o better-sqlite3 quando não há binário pré-compilado.
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm AS deps
WORKDIR /app
# Usa os headers do Node da própria imagem (compilação sem downloads extras)
ENV npm_config_nodedir=/usr/local
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
# Testes: docker build --target test .
# ---------------------------------------------------------------------------
FROM deps AS test
COPY tsconfig.json tsconfig.build.json vitest.config.ts ./
COPY src ./src
COPY test ./test
RUN npm run typecheck && npm test

# ---------------------------------------------------------------------------
# Build: compila o TypeScript e remove dependências de desenvolvimento
# ---------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------------------------------------------------------------------------
# Runtime enxuto, sem toolchain e executando como usuário não-root
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    JOB_HUNTER_DB=/app/data/jobs.db \
    JOB_HUNTER_OUTPUT=/app/output

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./

RUN mkdir -p /app/data /app/output && chown node:node /app/data /app/output
USER node

VOLUME ["/app/data", "/app/output"]
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["search"]
