# AGENTS.md

This AGENTS.md file provides comprehensive guidance for AI agents working with this codebase.

### Core Technologies

- **Bun** (backend runtime) + **Hono** (HTTP framework) — `apps/ai-agent-eval`
- **Next.js 14** (App Router) + **React 18.3** + **TypeScript** — `apps/ai-agent-eval-ui`
- **Tailwind CSS 3.4** and shadcn-style UI primitives (Radix UI + class-variance-authority)
- **pnpm** 10 + **Turborepo** 2 monorepo
- **Vitest** 4 (+ istanbul coverage) for tests, **ESLint** 9 + **Prettier** 3
- **pino** logging (use `getLogger()`), **pg-boss** queue, **postgres** (required) + optional **ClickHouse** for traces
- **Zod** 4 validation throughout

## Monorepo Structure

- `apps/ai-agent-eval` — Hono/Bun backend microservice (port 4097): traces, OTLP ingest, dashboard API, evaluation, LLM judge, red-team, benchmark imports, queue/worker
- `apps/ai-agent-eval-ui` — Next.js 14 frontend dashboard (dev port 3001): observability, datasets, metrics, experiments, pipelines, red-team
- `packages/tracing-sdk` — TypeScript SDK imported by agents to send traces
- `packages/tracing-sdk-python` — Python port of the tracing client
- `tooling/evals` — Shared eval tooling
- `docs/` — Architecture upgrade phases, reports
- `scripts/` — Benchmark prep (SQLite→DuckDB converters), etc.

## Essential Commands

### Development Workflow

```bash
pnpm dev:backend          # Start the backend (Hono/Bun, port 4097)
pnpm dev:ui               # Start the Next.js dashboard (port 3001)
pnpm worker               # Start the unified background worker (queue)
pnpm migrate              # Apply the Postgres schema
pnpm migrate:clickhouse   # Apply the ClickHouse schema (when used)
```

There is no root `pnpm dev` script — start backend and UI separately (see `package.json`).

### Code Quality

```bash
pnpm format:fix
pnpm lint:fix
pnpm typecheck
pnpm test
pnpm check                # typecheck && test && lint
```

- Run the typecheck command regularly to ensure your code is type-safe.
- Run the linter and the formatter when your task is complete.

## Typescript

- Write clean, clear, well-designed, explicit TypeScript
- Avoid obvious comments
- Avoid unnecessary complexity or overly abstract code
- Always use implicit type inference, unless impossible
- You must avoid using `any`
- Handle errors gracefully using try/catch and appropriate error types

## React

- Use functional components
- Add `data-test` for E2E tests where appropriate
- `useEffect` is a code smell and must be justified - avoid if possible
- Do not write many separate `useState`, prefer single state object (unless required)
- Server Components fetch data server-side; pass to `"use client"` interactive components
- Auth: every `fetch` uses `withAuthHeaders()` (Bearer from `NEXT_PUBLIC_DASHBOARD_API_KEY` / `NEXT_PUBLIC_EVALS_API_KEY`, default `local-dev`)
- Live updates: `EventSource` on `/dashboard/api/events` (SSE)

## Tests

- tests should be under <package_name>/__tests__
- Use filename.test.ts naming convention to name test files
- Use vitest and vitest istanbul for coverage
- Backend has vitest coverage; the UI currently has none

## Logging

Avoid using console.log, use the logging service like following (pseudo code):

```typescript
import { getLogger } from '@qwery/shared/logger';

[...]


const logger = await getLogger();
logger.info()

```

## Auth & Storage Notes

- API-key auth (Bearer / `x-api-key` / `apiKey` query) via `DASHBOARD_API_KEY` (default `local-dev`); optional `PROJECT_API_KEYS` JSON for per-project isolation; optional `ADMIN_API_KEY`.
- **PostgreSQL** — required for app config, auth, eval runs, and the job queue
- **ClickHouse** — required for trace/span telemetry (`STORAGE_BACKEND=dual` recommended)
- Encrypt LLM-judge credentials with `EVALS_CREDENTIALS_KEY` (AES-256-GCM; legacy alias `QWERY_EVAL_CREDENTIALS_KEY`) before saving provider API keys.