# AGENTS.md

This AGENTS.md file provides guidance for AI agents working on the `ai-agent-eval-ui` package — the Next.js dashboard for the qwery-eval evaluation platform.

### Core Technologies

- **Next.js 14** (App Router) + **React 18.3** + **TypeScript** strict
- **Tailwind CSS 3.4** + shadcn-style primitives (Radix UI + class-variance-authority)
- **@tanstack/react-table** ^8 for trace/dataset tables
- **lucide-react** icons
- Dev server port: **3001** (`next dev -p 3001`)
- Backend API port: **4097** (`apps/ai-agent-eval`)

### Package Layout

- `app/` — Next.js App Router pages (route = directory). All dashboard routes live under `app/dashboard/**`.
- `app/dashboard/projects/[id]/observability/[streamId]/page.tsx` — flagship observability stream explorer (sessions/traces/spans).
- `components/` — UI components grouped by feature: `observability/`, `metrics/`, `datasets/`, `experiments/`, `annotations/`, `red-team/`, `pipelines/`, `connectors/`, `integrations/`, `test-runs/`, `ui/` (shadcn-style primitives).
- `lib/api/` — One module per backend domain (`dashboard.ts`, `evaluation.ts`, `repository-experiments.ts`, `annotations.ts`, `red-team-runs.ts`, `alerts.ts`, `adaptive-metrics.ts`, `metric-calibration.ts`, `metric-feedback.ts`, …).
- `lib/server/` — Server-side data helpers (e.g. `dataset-management.ts`).
- `lib/hooks/` — Custom hooks (e.g. `use-annotations.ts`).
- `types/` — Shared TypeScript types mirroring backend responses.

### Backend Communication

- **Base URL:** `NEXT_PUBLIC_EVALS_API_BASE_URL` (default `http://localhost:4097`).
- **Auth:** every request sends `Authorization: Bearer <key>` via `withAuthHeaders()`. The key comes from `NEXT_PUBLIC_DASHBOARD_API_KEY` / `NEXT_PUBLIC_EVALS_API_KEY`, defaulting to `local-dev`.
- **Live updates:** `EventSource` on `/dashboard/api/events?projectId=...&apiKey=...` (SSE) — see `lib/api/dashboard-events.ts`. Consumers refetch on `trace.completed` / `eval.run.completed`.
- **Streaming runs:** `runEvalPipelineStream` in `lib/api/evaluation.ts` reads a fetch `ReadableStream` line-by-line (NDJSON).

### Components

- Hybrid Server / Client Components: pages fetch initial data server-side (`async` page components) and pass it to `"use client"` interactive components.
- No global state library (no Redux/Zustand/Jotai). State is `useState`/`useReducer` local to components, plus a single `ProgressJobsProvider` React Context for async-operation progress tracking.
- `localStorage` persists the active project id (`evals-active-project-id`); `sessionStorage` persists progress jobs.

### Commands

```bash
pnpm dev:ui        # from repo root — runs `next dev -p 3001`
pnpm --filter ai-agent-eval-ui dev
pnpm --filter ai-agent-eval-ui build
pnpm --filter ai-agent-eval-ui lint
```

There is **no `typecheck` or `test` script** in this package currently. Type-checking is covered by `next build`; there are no UI tests. Run `pnpm typecheck` / `pnpm test` from the repo root to cover the whole monorepo.

### TypeScript & React Discipline

- Write clean, clear, well-designed, explicit TypeScript.
- **Never use `any`** — use `unknown` + type guards (`isRecord`, `coerceString`, …) for backend payloads.
- Handle errors gracefully; surface fetch failures to the user rather than silently rendering empty states (the existing `try { fetch } catch { [] }` pattern in server components is an anti-pattern — prefer surfacing a `loadError`).
- Use functional components.
- `useEffect` is a code smell — justify or avoid; prefer derived state / `useMemo`.
- Prefer a single state object over many separate `useState` calls when the values are coupled.
- Add `data-test` attributes for E2E tests where appropriate.

### Logging

Do **not** use `console.*` in `app/`, `components/`, or `lib/`. Use the backend's `getLogger()` pattern when logging is needed (most UI code should not log).

### Notes

- The backend README and root `AGENTS.md` describe the full platform architecture.
- This package has zero test coverage today; adding vitest tests for `lib/api/*` (stream parsing, metric normalization, SSE handling) is high-value.
- Per-user auth is not wired — annotations hardcode `x-user-id: "local-user"` / `x-user-role: "annotator"`.