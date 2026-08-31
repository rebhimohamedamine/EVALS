# Frontend (apps/ai-agent-eval-ui) — Next.js 14 dashboard.
#
# Build from the MONOREPO ROOT so `turbo prune` can see the whole workspace:
#   docker build -f apps/ai-agent-eval-ui/Dockerfile -t qwery-eval-frontend .
# (docker-compose.yml does this automatically via context: . )
#
# NEXT_PUBLIC_* build args are baked into the client bundle at build time —
# they must be passed as --build-arg (or docker-compose `args:`), setting
# them at container runtime has no effect on already-built pages/bundles.

# ---- 1. Prune the workspace down to just this app + its own deps -----------
FROM node:22-slim AS pruner
RUN npm install --global turbo@2.6.0
WORKDIR /app
COPY . .
RUN turbo prune ai-agent-eval-ui --docker

# ---- 2. Install deps (cacheable) + build -------------------------------------
FROM node:22-slim AS builder
WORKDIR /app
RUN npm install --global pnpm@10.18.1
# Manifests only first, so this layer only re-runs when dependencies change,
# not on every source edit.
COPY --from=pruner /app/out/json/ .
RUN pnpm config set fetch-retries 5 \
  && pnpm config set fetch-retry-mintimeout 20000 \
  && pnpm config set fetch-retry-maxtimeout 120000 \
  && pnpm config set network-concurrency 4 \
  && pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .

# Public (browser-facing) base URL, baked into the client bundle. Point this
# at whatever origin the *browser* reaches this stack through — the nginx
# reverse proxy's published port in this compose stack.
ARG NEXT_PUBLIC_EVALS_API_BASE_URL=http://localhost:3080
ENV NEXT_PUBLIC_EVALS_API_BASE_URL=$NEXT_PUBLIC_EVALS_API_BASE_URL
ARG NEXT_PUBLIC_DASHBOARD_API_KEY
ENV NEXT_PUBLIC_DASHBOARD_API_KEY=$NEXT_PUBLIC_DASHBOARD_API_KEY

RUN pnpm turbo run build --filter=ai-agent-eval-ui

# ---- 3. Runtime image --------------------------------------------------------
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs frontend

# `output: standalone` traces only the production node_modules subset this
# app actually needs — deliberately NOT the full pnpm workspace install
# from the builder stage. Because outputFileTracingRoot (next.config.mjs)
# correctly points at the monorepo root, the traced output mirrors the
# real workspace layout: node_modules hoisted at the top, server.js nested
# at apps/ai-agent-eval-ui/server.js — NOT flattened to the app's own root.
# Static assets and public/ are excluded from standalone tracing and must
# be copied in separately, alongside that same nested path.
COPY --from=builder --chown=frontend:nodejs /app/apps/ai-agent-eval-ui/.next/standalone ./
COPY --from=builder --chown=frontend:nodejs /app/apps/ai-agent-eval-ui/.next/static ./apps/ai-agent-eval-ui/.next/static
COPY --from=builder --chown=frontend:nodejs /app/apps/ai-agent-eval-ui/public ./apps/ai-agent-eval-ui/public

USER frontend
EXPOSE 3001
CMD ["node", "apps/ai-agent-eval-ui/server.js"]
