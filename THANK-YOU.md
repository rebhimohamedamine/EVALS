# qwery-eval's Thank You Page

qwery-eval would not be possible without the open-source tools and
communities that make up its stack. This page credits what actually powers
`apps/ai-agent-eval`, `apps/ai-agent-eval-ui`, and `packages/tracing-sdk*`.

## Backend runtime & framework

**Bun**

Fast all-in-one JavaScript/TypeScript runtime — runs the `ai-agent-eval`
backend and its workers.

https://bun.sh

**Hono**

Lightweight, runtime-agnostic web framework powering the backend's HTTP API,
routing, and middleware.

https://hono.dev

**Model Context Protocol SDK**

Powers the `/mcp` endpoint that exposes runs, traces, metrics, and reports as
tools for AI coding assistants.

https://modelcontextprotocol.io

## Data & queue

**PostgreSQL** (via the `postgres` npm client)

Primary relational store for datasets, runs, monitors, and configuration.

https://www.postgresql.org

**ClickHouse**

Column-store analytics database used for high-volume trace/span telemetry
when `CLICKHOUSE_URL` is configured.

https://clickhouse.com

**DuckDB**

Embedded analytical database used to execute golden/candidate SQL for
execution-accuracy benchmark scoring.

https://duckdb.org

**pg-boss**

Postgres-backed job queue running eval-run execution, LLM-judge calls, OTLP
ingest, and monitor evaluation in the background worker.

https://github.com/timgit/pg-boss

## Validation, logging & observability

**Zod**

Schema validation for HTTP request/response bodies, OTLP payloads, and
LLM-judge JSON output, throughout the backend.

https://zod.dev

**pino**

Structured logging for the backend and its workers.

https://getpino.io

**OpenTelemetry**

Semantic conventions and SDKs behind the `/v1/traces` OTLP ingest path and
the `tooling/evals` functional-eval CLI.

https://opentelemetry.io

## Frontend

**Next.js** & **React**

App Router framework and UI library behind the `ai-agent-eval-ui` dashboard.

https://nextjs.org · https://react.dev

**TypeScript**

Strongly typed JavaScript used across every package in this monorepo.

https://www.typescriptlang.org

**Tailwind CSS**

Utility-first styling for the dashboard.

https://tailwindcss.com

**Radix UI**

Unstyled, accessible component primitives behind the dashboard's
shadcn-style UI components.

https://www.radix-ui.com

**TanStack Table**, **@xyflow/react**, **Recharts**, **react-grid-layout**

Power the dashboard's trace/dataset tables, agent graph view, charts, and
custom dashboard builder respectively.

https://tanstack.com/table · https://xyflow.com · https://recharts.org · https://github.com/react-grid-layout/react-grid-layout

**Storybook**

Component development and visual documentation for the dashboard.

https://storybook.js.org

## Build & test tooling

**Turborepo**

High-performance task runner across this pnpm monorepo.

https://turbo.build

**pnpm**

Fast, disk-space-efficient package manager and workspace manager.

https://pnpm.io

**Vite** & **Vitest**

Vitest (built on Vite) runs the test suite — including istanbul coverage —
across the backend, frontend, and SDKs.

https://vitejs.dev · https://vitest.dev

**ESLint** & **Prettier**

Linting and formatting, enforced consistently across the monorepo.

https://eslint.org · https://prettier.io

## Community & collaboration

**GitHub**

Hosts the code, issues, and pull requests at
[Guepard-Corp/evals](https://github.com/Guepard-Corp/evals).

https://github.com

---

Thank you to the maintainers and contributors of these projects for their
work — qwery-eval is built on top of it. ❤️
