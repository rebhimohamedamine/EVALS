# ai-agent-eval-ui

Next.js 14 dashboard for the **evals** AI-agent evaluation platform. Browse traces, datasets, metrics, experiments, pipelines, red-team runs, and LLM-judge integrations.

Part of the `evals` monorepo — see the root [`README.md`](../../README.md) and [`AGENTS.md`](../../AGENTS.md) for the full platform architecture.

## Stack

- **Next.js 14** (App Router) + **React 18.3** + **TypeScript** strict
- **Tailwind CSS 3.4** + shadcn-style primitives (Radix UI + class-variance-authority)
- **@tanstack/react-table** ^8, **lucide-react**
- **@xyflow/react** + **@dagrejs/dagre** (agent graph view), **recharts** (metrics/trends charts), **react-grid-layout** (custom dashboard builder)
- **Storybook** ^9 (`@storybook/nextjs`) for component development
- **Vitest** + **Testing Library** for the UI's growing test coverage

## Development

From the repository root:

```bash
pnpm dev:ui
# or
pnpm --filter ai-agent-eval-ui dev
```

The dev server runs on **http://localhost:3001**.

Build / start / lint / test / Storybook:

```bash
pnpm --filter ai-agent-eval-ui build
pnpm --filter ai-agent-eval-ui start
pnpm --filter ai-agent-eval-ui lint
pnpm --filter ai-agent-eval-ui test              # vitest run --coverage
pnpm --filter ai-agent-eval-ui storybook          # dev server on :6006
pnpm --filter ai-agent-eval-ui build-storybook
```

> This package has no `typecheck` script — type errors surface via `next build`. Run `pnpm typecheck` from the repo root to cover the whole monorepo.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_EVALS_API_BASE_URL` | `http://localhost:4097` | Backend (`apps/ai-agent-eval`) base URL |
| `INTERNAL_EVALS_API_BASE_URL` | — | Server-side fetch URL (Docker internal network) |

Human users authenticate via session cookies (`credentials: "include"`). Integrator clients use `EVAL_API_KEY` — see [docs/integrator-auth.md](../../docs/integrator-auth.md).

## Architecture notes

- Hybrid Server / Client Components: `app/dashboard/**` pages fetch initial data server-side, then pass it to `"use client"` interactive components.
- No global state library — component-local `useState`/`useReducer` + a single `ProgressJobsProvider` React Context for async-operation progress.
- Live updates via `EventSource` on `/dashboard/api/events` (SSE, session cookie).
- API clients live in `lib/api/*` (one module per backend domain); browser fetches use `withAuthHeaders()` + cookies.

See [`AGENTS.md`](./AGENTS.md) in this folder for agent guidance.