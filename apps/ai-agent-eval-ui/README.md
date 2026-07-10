# ai-agent-eval-ui

Next.js 14 dashboard for the **qwery-eval** AI-agent evaluation platform. Browse traces, datasets, metrics, experiments, pipelines, red-team runs, and LLM-judge integrations.

Part of the `qwery-eval` monorepo — see the root [`README.md`](../../README.md) and [`AGENTS.md`](../../AGENTS.md) for the full platform architecture.

## Stack

- **Next.js 14** (App Router) + **React 18.3** + **TypeScript** strict
- **Tailwind CSS 3.4** + shadcn-style primitives (Radix UI + class-variance-authority)
- **@tanstack/react-table** ^8, **lucide-react**

## Development

From the repository root:

```bash
pnpm dev:ui
# or
pnpm --filter ai-agent-eval-ui dev
```

The dev server runs on **http://localhost:3001**.

Build / start / lint:

```bash
pnpm --filter ai-agent-eval-ui build
pnpm --filter ai-agent-eval-ui start
pnpm --filter ai-agent-eval-ui lint
```

> This package has no `typecheck` or `test` script. Run `pnpm typecheck` / `pnpm test` from the repo root to cover the whole monorepo.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_EVALS_API_BASE_URL` | `http://localhost:4097` | Backend (`apps/ai-agent-eval`) base URL |
| `NEXT_PUBLIC_DASHBOARD_API_KEY` | `local-dev` | Bearer token sent on every request |
| `NEXT_PUBLIC_EVALS_API_KEY` | (same as above) | Alternate key (kept for compat) |

The API key is exposed to the browser (`NEXT_PUBLIC_*`) — acceptable for a self-hosted, single-tenant tool but not a substitute for per-user auth.

## Architecture notes

- Hybrid Server / Client Components: `app/dashboard/**` pages fetch initial data server-side, then pass it to `"use client"` interactive components.
- No global state library — component-local `useState`/`useReducer` + a single `ProgressJobsProvider` React Context for async-operation progress.
- Live updates via `EventSource` on `/dashboard/api/events` (SSE).
- API clients live in `lib/api/*` (one module per backend domain); all use `withAuthHeaders()` to inject the Bearer token.

See [`AGENTS.md`](./AGENTS.md) in this folder for agent guidance.