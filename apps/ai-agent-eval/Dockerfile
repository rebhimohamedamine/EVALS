# Backend (apps/ai-agent-eval) — Bun/Hono microservice.
#
# Build from the MONOREPO ROOT so `turbo prune` can see the whole workspace:
#   docker build -f apps/ai-agent-eval/Dockerfile -t qwery-eval-backend .
# (docker-compose.yml's `context: .` / `dockerfile: apps/ai-agent-eval/Dockerfile`
# does this automatically.)
#
# Bun runs the TypeScript source directly — there is no separate compile
# step, unlike the Next.js frontend.

# ---- 1. Prune the workspace down to just this app + its own deps -----------
FROM node:22-slim AS pruner
RUN npm install --global turbo@2.6.0
WORKDIR /app
COPY . .
RUN turbo prune ai-agent-eval --docker

# ---- 2. Install deps (cacheable) + copy pruned source -----------------------
FROM oven/bun:1 AS installer
WORKDIR /app
# oven/bun images ship only the `bun` binary, no npm/node — install pnpm via
# Bun's own (npm-compatible) global install instead.
RUN bun install --global pnpm@10.18.1
# Manifests only first, so this layer only re-runs when dependencies change,
# not on every source edit.
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .

# ---- 3. Runtime image --------------------------------------------------------
FROM oven/bun:1 AS runner
ENV NODE_ENV=production
WORKDIR /app/apps/ai-agent-eval
# oven/bun images already ship a non-root `bun` user (uid/gid 1000).
COPY --from=installer --chown=bun:bun /app /app
USER bun

EXPOSE 4097
CMD ["bun", "run", "src/index.ts"]
