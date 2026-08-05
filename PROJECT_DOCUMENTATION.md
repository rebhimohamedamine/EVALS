# qwery-eval — Technical Documentation

**Project name:** qwery-eval (package: `qwery-eval`, internal apps `ai-agent-eval` / `ai-agent-eval-ui`)

**Short description:** A self-contained LLM **observability and evaluation** platform for AI agents — a lightweight, locally-runnable alternative to hosted tools such as LangSmith or Braintrust. It ingests execution traces from agents, stores them, runs offline and online evaluations (heuristic metrics, LLM-as-judge, red-team, simulations), and surfaces everything through a dashboard UI.

**Documentation version:** 1.0

**Generation date:** 2026-06-26

> **Sourcing note.** Every statement in this document was derived from reading the repository at `C:\Users\Ahmed\test\qwery-eval`. Where behaviour could not be confirmed from source, it is explicitly flagged as *unconfirmed*. File paths are given relative to the repository root unless noted. The backend lives in `apps/ai-agent-eval`, the frontend in `apps/ai-agent-eval-ui`, and the SDKs in `packages/tracing-sdk` (TypeScript) and `packages/tracing-sdk-python` (Python).

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Repository Structure](#3-repository-structure)
4. [Technology Stack](#4-technology-stack)
5. [Functional Overview](#5-functional-overview)
6. [Backend Architecture](#6-backend-architecture)
7. [Frontend Architecture](#7-frontend-architecture)
8. [Database Design](#8-database-design)
9. [API Documentation](#9-api-documentation)
10. [Authentication and Authorization](#10-authentication-and-authorization)
11. [Evaluation Framework Core](#11-evaluation-framework-core)
12. [Dataset System](#12-dataset-system)
13. [Worker Architecture](#13-worker-architecture)
14. [LLM Integration](#14-llm-integration)
15. [Configuration System](#15-configuration-system)
16. [Security](#16-security)
17. [Error Handling](#17-error-handling)
18. [Logging and Observability](#18-logging-and-observability)
19. [Data Flow](#19-data-flow)
20. [End-to-End Example](#20-end-to-end-example)
21. [Design Decisions](#21-design-decisions)
22. [Known Limitations](#22-known-limitations)
23. [Developer Guide](#23-developer-guide)
24. [Glossary](#24-glossary)
25. [Conclusion](#25-conclusion)

---

## 1. Executive Summary

### What this project is

qwery-eval is a **trace-driven evaluation platform** for AI agents — particularly agents that generate SQL, call tools, and answer natural-language questions over data. It is composed of four cooperating pieces:

| Piece | Location | Role |
|---|---|---|
| **Backend microservice** | `apps/ai-agent-eval` | Hono/Bun HTTP API that receives traces, stores data, runs evaluations, and serves the dashboard data API. Listens on port **4097** by default. |
| **Frontend dashboard** | `apps/ai-agent-eval-ui` | Next.js 14 web app (port **3001**) for browsing traces, datasets, metrics, experiments, annotations, and red-team results. |
| **Tracing SDK (TS)** | `packages/tracing-sdk` | Library an agent imports to send traces, plus a rich offline-eval toolkit (datasets, scorers, red-team attackers, synthetic data generation, prompt optimizers, SQL benchmarks). |
| **Tracing SDK (Python)** | `packages/tracing-sdk-python` | Python port of the core tracing client. |

The README (`README.md:1-3`) summarises it as *“A self-contained LLM observability and evaluation system for AI agents. Think of it as a lightweight local alternative to LangSmith or Braintrust.”*

### Who it is built for

- **AI/agent engineers** who need to measure whether their agent works — both offline (regression testing against datasets/benchmarks) and online (monitoring live production traces).
- **Data/SQL-agent teams specifically.** The keyword list in `package.json` (`sql`, `mysql`, `mongodb`, `clickhouse`, `postgresql`, `duckdb`, …) and first-class support for SQL benchmarks (BIRD, WikiSQL, Spider) show the platform is tuned for text-to-SQL and data-engineering agents.
- **Teams that want self-hosting.** It runs locally with **zero external dependencies** (JSON-file storage) and scales up to Postgres + ClickHouse when needed.

### The problems it solves

1. **Observability** — Capturing what an agent actually did (LLM calls, tool calls, retrievals, token usage, latency, cost) as structured *traces* and *spans*.
2. **Offline evaluation** — Running an agent against a curated *dataset* of examples and scoring its outputs with heuristic metrics and LLM judges.
3. **Online evaluation** — Continuously sampling and scoring live production traces via *monitors*, raising *alerts* on regressions.
4. **Quality of the evaluators themselves** — A human-feedback loop (CLHF) that lets reviewers agree/disagree with automated scores and *retune* the LLM-judge prompts to better match human judgement.
5. **Adversarial safety testing** — *Red-team* attack orchestration (multi-turn jailbreak strategies) and safety metrics.
6. **Dataset bootstrapping** — Synthetic dataset generation and benchmark imports so teams aren't blocked on hand-labelling.

### The overall workflow

```mermaid
graph LR
  A[Agent + tracing-sdk] -->|traces| B[Backend API :4097]
  B --> C[(Storage: JSON / Postgres / ClickHouse)]
  B -->|enqueue| Q[Queue: pg-boss / JSON]
  Q --> W[Worker]
  W -->|LLM judge| L[LLM Providers]
  W --> C
  D[Dashboard UI :3001] -->|/dashboard/api, /evaluation| B
  B -->|SSE live updates| D
```

A developer instruments their agent with the SDK, traces flow into the backend, evaluations run (inline or via the background worker), results land in storage, and the dashboard renders them — with live updates pushed over Server-Sent Events.

---

## 2. High-Level Architecture

The backend follows a **hexagonal / clean architecture** (a.k.a. ports-and-adapters). The code is split into `domain` (pure business types and logic), `application` (use-cases that orchestrate domain logic), and `infrastructure` (HTTP, persistence, queue, LLM adapters). A single **dependency-injection container** (`apps/ai-agent-eval/src/infrastructure/container.ts`) wires concrete adapters into use-cases and is built once per process.

### Major components

| Component | Responsibility | Entry file |
|---|---|---|
| **HTTP server** | Hono app, route mounting, global error handling, auth middleware | `src/server.ts`, `src/index.ts` |
| **DI container** | Chooses storage adapters from env, instantiates ~60 use-cases and stores | `src/infrastructure/container.ts` |
| **Use-cases** | Application logic (create trace, run eval, judge, retune metric, …) | `src/application/use-cases/*` |
| **Domain** | Trace, Evaluation, Metric, Monitor, Red-Team, Adaptive-Metric models + registries | `src/domain/*` |
| **Persistence** | Postgres / JSON-file / ClickHouse repositories and stores | `src/infrastructure/persistence/*`, `src/infrastructure/clickhouse/*` |
| **Queue + Workers** | pg-boss (or JSON) background jobs; unified worker, judge worker, retention worker | `src/infrastructure/queue/*`, `src/workers/*` |
| **OTLP ingest** | OpenTelemetry/JSON trace ingestion | `src/infrastructure/otel/*` |
| **Event bus + SSE** | In-process pub/sub feeding the dashboard's live event stream | `src/infrastructure/events/dashboard-event-bus.ts` |
| **LLM judge adapters** | Multi-provider LLM-as-judge client | `src/infrastructure/adapters/*` |
| **Frontend** | Next.js dashboard | `apps/ai-agent-eval-ui/*` |
| **SDKs** | Trace emission + offline eval toolkit | `packages/tracing-sdk*`, |

### Architecture diagram

```mermaid
graph TD
  subgraph Client[Instrumented Agent]
    SDK[tracing-sdk core<br/>TracingSdk + wrappers]
  end

  subgraph Backend[apps/ai-agent-eval - Hono/Bun :4097]
    HTTP[HTTP Controllers + Auth middleware]
    UC[Use-cases - application layer]
    DOM[Domain - registries, metrics, rubrics]
    EVB[Dashboard Event Bus]
    QC[Queue Client]
  end

  subgraph Storage
    PG[(Postgres - config + traces)]
    CH[(ClickHouse - telemetry)]
    JSON[(JSON files - fallback)]
  end

  subgraph Async
    QUEUE[pg-boss queue]
    QW[queue.worker]
    JW[judge-interactions.worker]
    RW[retention.worker]
  end

  LLM[LLM Providers<br/>OpenAI / Anthropic / Gemini / Azure / Ollama]
  UI[Next.js Dashboard :3001]

  SDK -->|POST /traces, /v1/traces| HTTP
  HTTP --> UC --> DOM
  UC --> PG
  UC --> CH
  UC --> JSON
  UC --> QC --> QUEUE
  QUEUE --> QW --> UC
  QUEUE --> JW
  JW --> LLM
  UC -->|LLM judge| LLM
  UC --> EVB
  RW --> PG
  UI -->|REST + SSE| HTTP
  EVB -->|SSE| UI
```

### How components communicate

- **Agent → Backend:** HTTP (the SDK batches and POSTs trace JSON; never blocks the agent).
- **Backend internals:** direct in-process method calls through the DI container.
- **Backend → async work:** the **Queue Client** (`src/infrastructure/queue/queue.client.ts`) enqueues typed jobs; a separate **worker** process consumes them.
- **Backend → LLM:** HTTPS calls from the LLM-judge adapter.
- **Backend → UI live:** an in-process `EventEmitter` (`dashboard-event-bus.ts`) fans events out to an SSE endpoint.
- **UI → Backend:** REST over `fetch` with a Bearer token, plus an `EventSource` SSE connection.

---

## 3. Repository Structure

This is a **pnpm + Turborepo** monorepo (`pnpm-workspace.yaml`, `turbo.json`). Workspaces: `apps/*`, `packages/**`, `tooling/*`.

```
qwery-eval/
├── apps/
│   ├── ai-agent-eval/        # Backend microservice (Hono/Bun)
│   └── ai-agent-eval-ui/     # Frontend dashboard (Next.js 14)
├── packages/
│   ├── tracing-sdk/          # TypeScript SDK: tracing + offline eval toolkit
│   └── tracing-sdk-python/   # Python tracing SDK
├── tooling/
│   └── evals/                # Shared eval tooling
├── scripts/                  # Benchmark prep (SQLite→DuckDB converters), etc.
├── docs/                     # Architecture upgrade phases, reports
├── data/                     # Default JSON-file storage root (when no DB)
├── nginx/                    # Reverse-proxy config for docker-compose
├── docker-compose.yml        # Postgres (5434), ClickHouse (8124), web, server, nginx
├── feature-map.json          # Machine-readable map of features → API/UI/SDK surfaces
├── package.json / pnpm-workspace.yaml / turbo.json
└── README.md / AGENTS.md / ROADMAP.md / CHANGELOG.md
```

### Backend folder map (`apps/ai-agent-eval/src`)

| Folder | Purpose | Notable files |
|---|---|---|
| `domain/` | Pure business types & logic, no I/O | `trace.ts`, `evaluation.ts` (~1,800 lines of metric definitions), `monitor.ts`, `interaction.ts`, `red-team*.ts`, `adaptive-metric.ts` |
| `domain/ports/` | Repository interfaces (hexagonal ports) | `trace-repository.port.ts`, `dataset-repository.port.ts`, `evaluation-repository.port.ts`, … |
| `domain/registries/` | Pluggable metric / metric-pack / profile / extractor / benchmark registries | `metric.registry.ts`, `metric-pack.registry.ts`, `extractor.registry.ts` |
| `application/` | Services + ~50 use-cases | `metric-router.ts`, `safety-metrics.ts`, `adaptive-metric.service.ts`, `metric-retuner.ts`, `use-cases/*` |
| `application/simulation/` | Multi-turn agent simulation | `simulation-runner.ts` |
| `application/enrichment/` | Cost enrichment from token usage | `cost-enrichment.ts` |
| `rubrics/` | LLM-judge rubrics, prompt builder, seed criteria | `index.ts`, `llm-judge-prompt-builder.ts`, `llm-judge-seeds.ts` |
| `infrastructure/http/` | Hono controllers + auth | 18 controllers + `auth.middleware.ts`, `project-auth.ts` |
| `infrastructure/persistence/` | Postgres + JSON-file repositories/stores, migrations | `schema.sql`, `migrate.ts`, `db-retry.ts`, `project-scope.ts` |
| `infrastructure/clickhouse/` | ClickHouse client, schema, dual-write repo | `storage-backend.ts`, `dual-trace.repository.ts`, `schema.sql` |
| `infrastructure/queue/` | pg-boss + JSON queue, job types, handlers | `pg-boss-queue.ts`, `job-handlers.ts`, `queue.types.ts` |
| `infrastructure/otel/` | OTLP parsing + ingest | `otlp.parser.ts`, `otlp-to-trace.mapper.ts`, `ingest-otlp-batch.ts` |
| `infrastructure/events/` | Dashboard event bus | `dashboard-event-bus.ts` |
| `infrastructure/monitors/` | Trace→monitor listener | `monitor-trace-listener.ts` |
| `infrastructure/git/` | Git-ref resolution for repository experiments | `git-ref.service.ts` |
| `infrastructure/duckdb/` | SQLite→DuckDB helpers for benchmarks | |
| `workers/` | Background worker entrypoints | `queue.worker.ts`, `judge-interactions.worker.ts`, `retention.worker.ts` |
| `annotation/` | Human-annotation feature (own controllers/services/models) | `annotation.service.ts`, `annotation-queue.service.ts` |
| `config/` | Static config | `llm-models.json` (model pricing) |
| `scripts/` | Data migration / import-export / smoke tests | |

### Frontend folder map (`apps/ai-agent-eval-ui`)

| Folder | Purpose |
|---|---|
| `app/` | Next.js App Router pages (route = directory) |
| `app/dashboard/**` | All dashboard routes (projects, observability, metrics, datasets, pipelines, connectors, experiments, red-team, …) |
| `components/` | UI components grouped by feature: `observability/`, `experiments/`, `annotations/`, `metrics/`, `red-team/`, `datasets/`, `pipelines/`, `connectors/`, `ui/` (shadcn-style primitives) |
| `lib/api/` | Backend API client modules (one per domain) |
| `lib/server/` | Server-side data helpers |
| `types/` | Shared TypeScript types mirroring backend responses |

### Folder interactions

`app/dashboard/**` pages call `lib/api/*` clients → which call the backend's `/dashboard/api/*` and `/evaluation/*` routes → handled by controllers in `apps/ai-agent-eval/src/infrastructure/http` → which invoke use-cases from the container → which read/write the repositories in `infrastructure/persistence` and `infrastructure/clickhouse`.

---

## 4. Technology Stack

| Layer | Technology | Why it exists (evidence) |
|---|---|---|
| **Backend runtime** | **Bun** ≥ 1.x | `apps/ai-agent-eval/package.json` scripts use `bun run`; the entrypoint exports `{ port, fetch }` (Bun.serve style) in `src/index.ts`. Bun gives fast startup, native TS, and a built-in HTTP server. |
| **Backend web framework** | **Hono** ^4.10 | `src/server.ts` builds `new Hono()`. Lightweight, runtime-agnostic, good middleware model. |
| **Validation** | **Zod** ^4 + `@hono/zod-validator` | Request body/query validation across controllers; also used to validate OTLP payloads and LLM-judge JSON responses. |
| **Backend DB driver** | **postgres** (`postgres` npm, ^3.4) | `container.ts` builds the pool with tuned timeouts/backoff. |
| **OLAP store** | **ClickHouse** (24.8) via HTTP | Telemetry (traces/spans/eval results) optimised for analytics; `infrastructure/clickhouse/*`. |
| **Queue** | **pg-boss** ^10 (Postgres-backed) | `pg-boss-queue.ts`; falls back to a JSON-file queue when no DB. |
| **Logging** | **pino** ^9 (+ `pino-pretty` in dev) | `src/lib/logger.ts`; dev script pipes to `pino-pretty`. |
| **Spreadsheet I/O** | **xlsx** 0.18.5 | Dataset import/export. |
| **IDs** | **uuid** ^11 | Trace/step/run IDs. |
| **Frontend framework** | **Next.js** ^14.2 (App Router) + **React** ^18.3 | `apps/ai-agent-eval-ui/package.json`. *Note:* the root README (`README.md:11`) calls the UI “React/Vite”, but the actual dependency is Next.js 14 — the README is **outdated** on this point. |
| **Styling** | **Tailwind CSS** ^3.4 | `tailwindcss` + `postcss` + `autoprefixer`. |
| **UI primitives** | **Radix UI** + shadcn/ui pattern + **class-variance-authority** | `@radix-ui/react-slot`, `@radix-ui/react-tabs`, `components/ui/*`. |
| **Tables** | **@tanstack/react-table** ^8 | Trace/dataset tables. |
| **Icons** | **lucide-react** | |
| **SQL benchmark engine** | **DuckDB** (`@duckdb/node-api`) | Executes golden/candidate SQL for execution-accuracy scoring and validates synthetic datasets. |
| **Monorepo tooling** | **pnpm** 10 + **Turborepo** 2 | `pnpm-workspace.yaml`, `turbo.json`. |
| **Testing** | **Vitest** ^4 + istanbul coverage | Tests under `__tests__/` per package; `pnpm test`. |
| **E2E** | **Playwright** ^1.56 | Root devDependency. |
| **Lint/format** | **ESLint** 9 + **Prettier** 3 (+ import sort) | |
| **LLM providers (judge)** | OpenAI, Anthropic, Gemini/Vertex, Azure OpenAI, Ollama | `configured-llm-judge-client.adapter.ts`. |

The Python SDK (`packages/tracing-sdk-python`) uses only the standard library (`threading`, `queue`, `http`) to mirror the TS tracing client.

---

## 5. Functional Overview

The product's feature taxonomy is encoded in `feature-map.json`. The features fall into four categories: **Observability**, **Evaluations**, **Agent simulations**, and **Library**.

| Feature | Category | API surface | UI surface |
|---|---|---|---|
| Tracing | Observability | `/traces`, `/v1/traces` | `/dashboard/projects/:id/observability`, `…/traces/:traceId` |
| Annotations | Observability | `/annotations`, `/annotations/queues` | `…/annotations` |
| Metric feedback (CLHF) | Observability | `/metrics/feedback` | observability stream pages |
| Adaptive metrics (CLHF) | Observability | `/metrics/adaptive`, `/metrics/calibration` | `/dashboard/metrics`, `…/metrics/:id` |
| Experiments | Evaluations | `/evaluation`, `/repositories` | `…/experiments`, `…/test-runs` |
| Online monitors | Evaluations | `/evaluation/monitors` | observability stream pages |
| Alerts | Evaluations | `/alerts` | observability stream pages |
| Multi-turn simulations | Agent simulations | `/evaluation/simulations/run` | `…/experiments` |
| Red team | Agent simulations | `/evaluation/red-team` | `…/red-team` |
| Datasets | Library | `/evaluation/datasets`, `…/from-traces`, `/datasource/benchmark/*` | `/dashboard/datasets` |

### 5.1 Tracing

**Purpose:** record agent executions. **Entry points:** `POST /traces` (native) and `POST /v1/traces` (OTLP). **Files:** `tracing.controller.ts`, `otel/*`, `create-trace.use-case.ts`, `add-step.use-case.ts`, `complete-trace.use-case.ts`. **Output:** a stored `Trace` with child `TraceStep`s, token totals, latency, and (after enrichment) cost.

### 5.2 Offline evaluation (Experiments)

**Purpose:** score an agent's outputs against a dataset. **Entry point:** `POST /evaluation/runs` → execute (inline or queued). **Services:** `StartEvaluationRunUseCase`, `ExecuteEvaluationRunUseCase`, `ExecuteEvaluationInlineUseCase`, the `metric-router`, and the LLM-judge scorer. **Output:** per-example `EvaluationResult`s with `MetricResult[]` and an aggregate score; persisted to Postgres + ClickHouse + files.

### 5.3 Online monitors & alerts

**Purpose:** continuously score live traces and alert on regressions. **Flow:** trace completes → `monitor-trace-listener` samples enabled monitors → enqueues `MONITOR_EVAL` → `EvaluateTraceMonitorUseCase` judges the trace → publishes events → alert rules evaluated.

### 5.4 Online interaction judging

**Purpose:** batch-judge ingested production “interactions”. **Flow:** `POST /interactions` → `JUDGE_INTERACTION` job → `SelectInteractionsForEvalUseCase` finds interactions missing metric evals → `JudgeInteractionUseCase` judges each using a rubric and writes `interaction_evals`.

### 5.5 CLHF (Continuous Learning from Human Feedback)

**Purpose:** make the LLM judges agree with humans. Reviewers submit agree/disagree feedback (`/metrics/feedback`); when enough accumulates, the metric can be **retuned** (`/metrics/adaptive/.../retune`) to produce a new version with improved criteria + few-shot examples, then **recalculated** over historical entities.

### 5.6 Red team & simulations

**Purpose:** adversarial and multi-turn testing. Red-team uses attacker LLMs with jailbreak strategies (Crescendo, GOAT) and scores safety metrics; simulations drive multi-turn conversations with an LLM user simulator and judge each turn.

### 5.7 Datasets & benchmarks

**Purpose:** curate test data. Datasets can be created manually, from traces, synthetically, or imported from SQL benchmarks (BIRD/WikiSQL/Spider/Spider2-lite/RelBench).

### Sequence diagram — an offline eval run

```mermaid
sequenceDiagram
  participant U as UI / SDK
  participant API as Backend API
  participant UC as ExecuteEvaluationRun
  participant AG as Agent executor
  participant MR as metric-router
  participant J as LLM Judge
  participant DB as Storage

  U->>API: POST /evaluation/runs (datasetId, metrics)
  API->>UC: start + execute
  loop each example
    UC->>AG: executeAgent(input)
    AG-->>UC: agentOutput
    UC->>MR: computeAllMetrics(golden, output)
    MR->>J: judge (LLM-judged metrics)
    J-->>MR: scores + reasons
    MR-->>UC: MetricResult[]
    UC->>DB: saveResult
  end
  UC->>DB: update run = completed
  UC->>API: publish eval.run.completed (SSE)
```

---

## 6. Backend Architecture

### 6.1 Layered (hexagonal) design

```
HTTP Controllers  ── infrastructure/http/*  (Hono routes, Zod validation)
      │ call
Use-cases         ── application/use-cases/*  (orchestration)
      │ use
Domain            ── domain/*  (pure logic, ports as interfaces)
      ↑ implemented by
Adapters          ── infrastructure/{persistence,clickhouse,queue,otel,adapters}
```

The **dependency rule** points inward: controllers depend on use-cases, use-cases depend on domain ports, and infrastructure implements those ports. Concrete wiring happens only in `container.ts`.

### 6.2 Dependency injection (`container.ts`)

`buildContainer()` (memoised via `getContainer()`):

1. Reads `DATABASE_URL` and DB tuning vars, builds the `postgres` pool (small `max` = 3 by default for limited-connection tiers; exponential reconnect backoff; prepared statements disabled for PgBouncer compatibility — `container.ts:118-134`).
2. Selects the trace repository via `createTraceRepository({ sql, storageBackend: resolveStorageBackend() })`.
3. For every other repository it applies the same rule: **`sql ? new PostgresXRepository(sql) : new JsonFileXRepository()`** (datasets, evaluations, conversation datasets/evals, prompts).
4. Instantiates Postgres-backed **stores** (annotations, LLM-judge integrations, observability metrics, monitors, alert rules/history, adaptive metrics, metric feedback, recalculation, red-team runs). These have **no JSON fallback** — config-style features require Postgres.
5. Constructs ~60 use-cases and CLHF services, returning a frozen object consumed by `server.ts`.

### 6.3 Routing & middleware (`server.ts`)

- Global middleware: `logger()` and `cors()` on `*`.
- `app.onError` maps `ProjectAccessDeniedError → 403`, `DatabaseConnectivityError`/transient DB errors `→ 503`, everything else `→ 500`.
- `GET /health` (public) and `GET /health/db` (reports storage mode + table existence).
- Auth (`bearerAuthMiddleware`) is applied per route group via `app.use("/prefix/*", auth)` *before* mounting each controller. The dashboard's legacy HTML is public; its `/dashboard/api/*` routes require auth.
- Routes are mounted with `app.route(prefix, controller)` for: `/v1` (OTLP), `/dashboard`, `/traces`, `/annotations`, `/metrics/*`, `/interactions`, `/evaluation` (+ monitors, simulations, llm-judge, nocode pipelines), `/datasource`, `/prompt-studio`, `/repositories`, `/alerts`, `/evaluation/red-team`.

### 6.4 Use-cases

Use-cases are single-responsibility classes with an `execute()` method, constructor-injected with the ports they need. Examples:
- `CreateTraceUseCase(traceRepository)` — validates and persists a new trace.
- `ExecuteEvaluationRunUseCase(datasetRepository, evaluationRepository, agentExecutor)` — runs an agent over a dataset and scores it.
- `RetuneAdaptiveMetricUseCase(metricFeedbackService, adaptiveMetricService)` — proposes an improved metric version.

### 6.5 Background jobs & scheduling

The backend itself does not run job loops; a separate **worker** process does (see §13). Controllers enqueue typed jobs through the queue client. There is no in-process cron; the retention worker is intended to be run by an external scheduler.

### 6.6 Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant MW as Auth middleware
  participant CT as Controller (Hono + Zod)
  participant UC as Use-case
  participant R as Repository
  C->>MW: HTTP request + Bearer token
  MW->>MW: isValidApiKey? (else 401)
  MW->>CT: c.set("apiKey", key)
  CT->>CT: zValidator(json/query)
  CT->>UC: execute(command)
  UC->>R: read/write (withDbRetry)
  R-->>UC: domain entity
  UC-->>CT: result
  CT-->>C: c.json(result)
  Note over CT,C: errors bubble to app.onError → 403/503/500
```

---

## 7. Frontend Architecture

### 7.1 Framework (confirmed)

**Next.js 14.2 with the App Router, React 18.3, TypeScript strict, Tailwind 3.4, Radix UI / shadcn-style components.** Confirmed from `apps/ai-agent-eval-ui/package.json` (`next ^14.2.35`, `react ^18.3.1`, `tailwindcss ^3.4.19`, `@radix-ui/*`, `@tanstack/react-table`). The dev server runs on **port 3001** (`next dev -p 3001`). *(The root README's "React/Vite" description is stale; the local `AGENTS.md` warns this is a non-standard Next.js build.)*

### 7.2 Route map (selected)

| Route | Page file | Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Redirect to `/dashboard` |
| `/dashboard` | `app/dashboard/page.tsx` | Projects list + creation |
| `/dashboard/connectors` | `…/connectors/page.tsx` | HTTP connector management |
| `/dashboard/pipelines` | `…/pipelines/page.tsx` | No-code eval pipelines |
| `/dashboard/datasets[/…]` | `…/datasets/**` | Dataset library + detail (benchmark / single-turn / multi-turn) |
| `/dashboard/metrics[/:id]` | `…/metrics/**` | Metric library + calibration detail |
| `/dashboard/prompts` | `…/prompts/page.tsx` | Prompt Studio |
| `/dashboard/projects/:id/observability/:streamId` | `…/observability/[streamId]/page.tsx` | Trace/stream explorer |
| `…/observability/:streamId/feedback` | `…/feedback/page.tsx` | Metric feedback (CLHF) |
| `/dashboard/projects/:id/traces/:traceId` | `…/traces/[traceId]/page.tsx` | Single trace waterfall/detail |
| `/dashboard/projects/:id/experiments` | `…/experiments/page.tsx` | Experiments & comparisons |
| `/dashboard/projects/:id/annotations` | `…/annotations/page.tsx` | Annotation workspace |
| `/dashboard/projects/:id/red-team` | `…/red-team/page.tsx` | Red-team scenarios + results |
| `/dashboard/projects/:id/test-runs` / `…/overview` | resp. pages | Run history & summaries |
| `/dashboard/projects/:id/integrations` | `…/integrations/page.tsx` | LLM-judge integrations config |

### 7.3 Feature areas → components

- **Observability:** `components/observability/*` — `TraceTable`, `TraceSessionInspector`, `SpanExecutionsTable`, `SessionsTable`, `EvaluationHierarchyPanel`, `MetricResultCell`, `MetricFeedbackPanel`, `MetricRecalculationPanel`, `MetricRetuneBanner`, `AlertsView`, trends/agent-graph views.
- **Metrics & CLHF:** `components/metrics/*` + `lib/api/{adaptive-metrics,metric-calibration,metric-feedback}.ts`.
- **Experiments:** `components/experiments/*` — `RepositoryExperimentsWorkspace`, `ComparisonWorkspace`, `ExperimentCatalog`, `NewComparisonPanel`, `GitRefDisplay`.
- **Annotations:** `components/annotations/*` — `AnnotationPanel`, `AnnotationQueuesPanel`.
- **Pipelines/Connectors:** pipeline builder + connector tester.
- **Red-team:** `components/red-team/*` dashboard + history.

### 7.4 Backend communication

- **Base URL:** `NEXT_PUBLIC_EVALS_API_BASE_URL` (default `http://localhost:4097`; a trailing `/dashboard` is stripped).
- **Auth:** every request sends `Authorization: Bearer <key>` via a `withAuthHeaders()` helper; the key comes from `NEXT_PUBLIC_DASHBOARD_API_KEY` / `NEXT_PUBLIC_EVALS_API_KEY`, defaulting to `local-dev`.
- **Modules:** `lib/api/{dashboard,evaluation,repository-experiments,annotations,annotation-queues,adaptive-metrics,metric-calibration,metric-feedback,red-team-runs,…}.ts`.

### 7.5 State management & data fetching

Hybrid Server/Client Components: pages fetch initial data server-side (`async` page components) and pass it to `"use client"` interactive components. **No React Query / SWR** — direct `fetch` with `cache: "no-store"` and component-local `useState`. React Context (`ProgressJobsProvider`) tracks async operation progress; `localStorage` persists the active project. Live updates are available via the backend SSE endpoint.

> *Because the key is exposed as `NEXT_PUBLIC_*`, it is shipped to the browser — acceptable for a self-hosted single-tenant tool but not a substitute for per-user auth (see §16).*

---

## 8. Database Design

qwery-eval supports **three storage modes**, resolved by `resolveStorageBackend()` (`infrastructure/clickhouse/storage-backend.ts`):

1. **JSON files** — when `DATABASE_URL` is unset. Data under `data/` (`traces/`, `single-turn/`, `multi-turn/`, `benchmark/`, plus top-level `datasets.json`, `evaluation-runs.json`, …).
2. **Postgres** — when `DATABASE_URL` is set (default backend).
3. **ClickHouse** — when `CLICKHOUSE_URL` is set or `STORAGE_BACKEND=clickhouse|dual`.

`STORAGE_BACKEND` env var (`postgres|clickhouse|dual`) overrides auto-detection. **`dual`** writes traces/spans to *both* ClickHouse and Postgres/JSON and reads ClickHouse-first with fallback (`dual-trace.repository.ts`). The rationale: **config data stays in Postgres; high-volume telemetry goes to ClickHouse** for analytics, while dual-write preserves durability if ClickHouse is briefly unavailable.

### 8.1 Postgres schema

The base schema lives in `infrastructure/persistence/schema.sql` (395 lines) and is extended by 16 dated migration files in `infrastructure/persistence/migrations/`. Tables grouped by domain:

| Domain | Tables | Notes |
|---|---|---|
| **Tracing** | `traces`, `trace_steps`, `eval_projects` | `traces` keyed by `id`, scoped by `api_key` + `project_id`; `trace_steps` cascade-delete with `(trace_id, sequence)` unique. |
| **Single-turn eval** | `eval_datasets`, `eval_dataset_examples`, `eval_runs`, `eval_results` | Versioned examples (`version_id`); runs hold a `metrics` JSONB config. |
| **Multi-turn eval** | `conversation_datasets`, `conversation_examples`, `conversation_eval_runs`, `conversation_eval_results` | `turns` JSONB, per-turn + conversation-level metrics. |
| **Prompt Studio** | `prompts`, `prompt_versions`, `eval_run_prompts` | Monotonic version numbers; `hash` for dedup; links runs ↔ prompt versions. |
| **Online interactions** | `interactions`, `interaction_evals` | `interaction_evals` unique on `(interaction_id, metric_name, rubric_id, rubric_version)`. |
| **Observability metrics** | `observability_metric_results` | PK `(project_id, level, entity_id)`; `level ∈ span/trace/session`. |
| **LLM-judge integrations** | `llm_judge_integrations`, `project_llm_judge_settings`, `llm_metric_evaluation_runs` | `encrypted_credentials` stores AES-GCM envelopes. |
| **Adaptive metrics (CLHF)** | `adaptive_metrics`, `adaptive_metric_versions` | Partial-unique “one active version per metric”; versions hold `system_prompt`, `criteria_prompt`, `few_shot_examples`. |
| **Monitors & alerts** | `monitors`, `alert_rules`, `alert_history` | `sample_rate`, webhook config, severity, fired-history. |
| **Annotations** | `annotations`, `annotation_config`, `annotation_queues`, `annotation_queue_items` | Soft delete via `deleted_at`. |
| **Red team** | `red_team_runs` | Status + JSON payload. |
| **Metric feedback (CLHF)** | `metric_feedback` | `verdict ∈ agree/disagree`, `suggested_score`, `qualitative_feedback`. |
| **Metric recalculation** | `metric_recalculation_runs` | Progress counters + `comparisons` deltas. |
| **No-code pipelines** | `eval_connectors`, `eval_pipelines`, `eval_pipeline_runs` | `nodes`/`edges` JSONB DAG. |
| **Inline trace eval** | `trace_evals` | One-row-per-trace cached eval. |
| **Repository experiments** | `repository_experiment_runs`, `repository_experiment_variants`, `repository_experiment_artifacts` | git-ref A/B with per-variant results + artifacts. |

> *Column-level detail (types, indexes, FKs) is preserved in `schema.sql` and the migration files; the grouping above is the authoritative inventory of tables.*

### 8.2 Entity-relationship (core eval + tracing)

```mermaid
erDiagram
  eval_projects ||--o{ traces : has
  traces ||--o{ trace_steps : contains
  traces ||--o{ annotations : labeled_by
  eval_datasets ||--o{ eval_dataset_examples : contains
  eval_datasets ||--o{ eval_runs : evaluated_by
  eval_runs ||--o{ eval_results : produces
  eval_dataset_examples ||--o{ eval_results : scored_in
  conversation_datasets ||--o{ conversation_examples : contains
  conversation_datasets ||--o{ conversation_eval_runs : evaluated_by
  conversation_eval_runs ||--o{ conversation_eval_results : produces
  adaptive_metrics ||--o{ adaptive_metric_versions : has_versions
  adaptive_metric_versions ||--o{ metric_feedback : reviewed_by
  monitors ||--o{ alert_history : may_fire
  alert_rules ||--o{ alert_history : fires
```

### 8.3 ClickHouse schema

`infrastructure/clickhouse/schema.sql` defines three `ReplacingMergeTree(UpdatedAt)` tables, partitioned monthly:

| Table | Order key | Holds |
|---|---|---|
| `trace_summaries` | `(ProjectId, StartedAt, TraceId)` | Trace-level rollup incl. `CostUsd`, `SpanCount`, token totals |
| `spans` | `(ProjectId, TraceId, SpanId)` | Per-span records |
| `eval_results` | `(ProjectId, RunId, ResultId)` | Eval results for analytics |

`ReplacingMergeTree` deduplicates on the order key, using `UpdatedAt` as the version — late updates eventually replace earlier rows (merge timing is not guaranteed; *flagged as an analytics-consistency caveat*).

### 8.4 Resilience

`infrastructure/persistence/db-retry.ts` classifies transient errors (Postgres SQLSTATE connection classes, Node `ECONN*`/`ETIMEDOUT`, message keywords) and `withDbRetry()` retries with exponential backoff (default 2 retries, 120 ms→1 s). Non-transient failures surface as `DatabaseConnectivityError` → HTTP 503. Migrations are idempotent (`CREATE … IF NOT EXISTS`) and tracked in a `schema_migrations` table (`migrate.ts`).

---

## 9. API Documentation

All routes except `/health*` and the legacy dashboard HTML require `Authorization: Bearer <apiKey>`. The OTLP route additionally accepts `x-api-key`. A consolidated reference (grouped by controller) follows; representative endpoints are detailed with request/response.

### 9.1 Endpoint inventory (selected, grouped)

**Tracing — `tracing.controller.ts`** (`/traces`)
| Method | Path | Purpose |
|---|---|---|
| POST | `/traces` | Create a trace |
| GET | `/traces` | List traces (project/conversation/status/limit/offset) |
| GET | `/traces/:id` | Get trace + steps |
| POST | `/traces/:id/steps` | Append a step |
| POST | `/traces/:id/complete` | Complete with output |
| POST | `/traces/:id/fail` | Mark failed |

**OTLP — `otel/otlp.controller.ts`** (`/v1`)
| POST | `/v1/traces` | OTLP/JSON ingest → enqueues `TRACE_INGEST_OTLP`, returns 202 `{jobId,status:"queued"}` |

**Dashboard — `dashboard.controller.ts`** (`/dashboard`)
| GET | `/dashboard/api/events` | SSE live event stream |
| GET | `/dashboard/api/traces[/:id]` | Trace list / detail |
| GET/POST/DELETE/PATCH | `/dashboard/api/projects…` | Project CRUD + bookmark |
| GET | `/dashboard/api/projects/:id/spans` | Span analytics |

**Evaluation — `evaluation.controller.ts`** (`/evaluation`): datasets (`/datasets`, `/datasets/from-traces`, `/datasets/:id/examples`), runs (`/runs`, `/runs/:id`, `/runs/:id/execute`, `/runs/:id/results`, `/runs/compare`), direct trace eval (`/evaluate-traces`), observability metrics (`/compute-observability-metrics`, `/observability-metrics`), conversation eval, and LLM-judge integration routes (`/llm-judge/integrations*`, `/llm-judge/metric-runs*`).

**Other controllers:** `/datasource/benchmark/*` (benchmark imports), `/annotations` + `/annotations/queues`, `/prompt-studio/*`, `/interactions`, `/evaluation/monitors`, `/alerts`, `/evaluation/red-team/*`, `/evaluation/simulations/run`, `/repositories/*` (repository experiments), `/metrics/{feedback,calibration,adaptive}/*`.

> The exact sub-routes are defined in each controller's `.get/.post/.patch/.delete` calls; the groups above capture the principal endpoints.

### 9.2 Detailed examples

**`POST /traces`** — create a trace
- **Auth:** Bearer required. **Service:** `CreateTraceUseCase`. **DB:** insert into `traces`.
- **Request:**
```json
{ "projectId": "my-project", "agentVersion": "1.0.0", "modelName": "gpt-4o", "input": "How many users signed up last week?" }
```
- **Response (201):** `{ "id": "<traceId>", "status": "running", … }`
- **Errors:** 401 (bad key), 422 (`TraceDomainError`), 503 (DB transient).

**`POST /evaluation/runs`** — start an eval run
- **Auth:** Bearer. **Service:** `StartEvaluationRunUseCase`. **DB:** insert `eval_runs` (status `pending`).
- **Request:** `{ "datasetId": "...", "agentVersion": "1.2.0", "agentUrl": "http://localhost:9000/run", "metrics": { "sql": ["sql_exact_match"] } }`
- **Response:** `{ "runId": "...", "status": "pending" }`

**`POST /v1/traces`** — OTLP ingest
- **Auth:** Bearer or `x-api-key`. Optional `x-qwery-project-id` / `x-project-id`. **Returns 202** with a `jobId`; ingestion is asynchronous.
- **Errors:** 400 (invalid JSON), 415 (non-JSON content type), 422 (invalid OTLP), 403 (project access).

**`POST /datasource/benchmark/bird`** — import BIRD
- **Request:** `{ "datasetName": "benchmark-bird-formula-1", "task": "formula_1", "limit": 20, "datasourceRoot": "C:/path/to/MINIDEV" }`
- **Effect:** imports BIRD rows as dataset examples (`input`=question, `groundTruth`=SQL, plus evidence/complexity/db paths in metadata).

### 9.3 Validation & errors

Controllers validate input with `zValidator("json"|"query", schema)`. Validation failures and bad payloads return **400**. Auth failures return **401/403**. Not-found domain errors return **404**, domain invariants **422**, missing-integration conflicts **409**, DB transient **503**, unhandled **500**. Both controller-local handlers and the global `app.onError` enforce this consistently.

---

## 10. Authentication and Authorization

### 10.1 Bearer auth (`auth.middleware.ts` + `project-scope.ts`)

`bearerAuthMiddleware()` resolves the key from, in order: `Authorization: Bearer <token>` → `x-api-key` header → `apiKey` query param. It validates via `isValidApiKey()`, which accepts a key if it equals `DASHBOARD_API_KEY`, equals `ADMIN_API_KEY`, or appears in the `PROJECT_API_KEYS` JSON map. On failure it returns **401**. On success the key is stored on the Hono context for downstream authorization. A separate `adminAuthMiddleware()` enforces `ADMIN_API_KEY` (Bearer only) and returns **403** on mismatch.

### 10.2 Project scoping / multi-tenancy

- `PROJECT_API_KEYS='{"team-a-key":"project-a"}'` binds a key to a project.
- `resolveProjectFromApiKey(key)` returns the mapped project, or `DEFAULT_PROJECT_ID` for the dashboard/admin keys.
- `assertProjectAccess(key, projectId)` enforces the binding only when `PROJECT_API_KEYS` is configured; otherwise any valid key may access any project. A violation throws `ProjectAccessDeniedError` → **403**.
- `project-id-aliases.ts` maps legacy trace UUIDs to canonical project slugs and expands queries so historical data remains reachable after migration.

### 10.3 Roles & API keys

| Key | Purpose |
|---|---|
| `DASHBOARD_API_KEY` | Primary dashboard/SDK key (dev default `local-dev`). |
| `ADMIN_API_KEY` | Optional admin-only key for destructive/privileged ops. |
| `PROJECT_API_KEYS` | Optional per-project key→project map enabling tenant isolation. |

There is **no per-user identity/session/JWT system** — auth is API-key based. This is appropriate for a self-hosted, team-internal tool but is not multi-user RBAC (see §16/§22).

### 10.4 Auth flow

```mermaid
graph TD
  A[Request] --> B{Bearer / x-api-key / query?}
  B -->|none| E[401]
  B -->|key| C{isValidApiKey?}
  C -->|no| E
  C -->|yes| D[set apiKey on context]
  D --> F{PROJECT_API_KEYS set?}
  F -->|no| G[allow]
  F -->|yes| H{assertProjectAccess}
  H -->|mismatch| I[403 ProjectAccessDenied]
  H -->|ok| G
```

---

## 11. Evaluation Framework Core

This is the heart of qwery-eval. It combines **heuristic (code) metrics**, **LLM-as-judge metrics**, and a **human-feedback learning loop**.

### 11.1 The evaluation pipeline

There are two execution paths, both ending in scored `MetricResult`s:

1. **Agent-execution path** (`ExecuteEvaluationRunUseCase`, `execute-evaluation-run.use-case.ts`): for each dataset example, call the configured agent (`agentExecutor.executeAgent`), then score the output; runs a preflight check on the first example, updates run status `pending→running→completed/failed`, persists results, writes ClickHouse analytics, and publishes `eval.run.completed`.
2. **Inline path** (`ExecuteEvaluationInlineUseCase`, `execute-evaluation-inline.use-case.ts`): the client supplies pre-computed outputs; the backend extracts artifacts, scores built-in + LLM-judged metrics, merges client-supplied custom metric scores, and aggregates.

**Aggregation:** an example's score is the mean of its metric scores; `passed = score >= PASS_THRESHOLD` (0.8, `domain/evaluation.ts`). A run reports `{ total, passed, failed, avgScore, results }`.

```mermaid
flowchart TD
  DS[Dataset examples] --> EX[Extract artifacts<br/>sql / finalAnswer / toolCalls / chart]
  EX --> RM[metric-router: executeResolvedMetrics]
  RM -->|code metrics| CM[Heuristic scores]
  RM -->|llm_judge metrics| LJ[score-llm-metrics → LLM judge]
  CM --> AGG[Aggregate mean → passed?]
  LJ --> AGG
  AGG --> P[(Persist: Postgres + ClickHouse + files)]
  P --> EVT[Publish eval.run.completed → SSE]
```

### 11.2 Metrics

Metric definitions live in `domain/evaluation.ts` (~1,800 lines) and are organised by **scope**: `case`, `span`, `trace`, `session`. Categories include:

- **SQL:** `sql_exact_match`, `sql_normalized_match`, `sql_syntax_valid`, `sql_execution_valid`, `execution_accuracy`, `table_retrieval_f1`, `column_mapping_f1`, `join_key_f1`, `predicate_f1`, `query_decomposition_score`.
- **Chart:** `chart_svg_valid`, `chart_type_match`, `chart_svg_similarity` (weighted values/labels/marks), `chart_data_present`.
- **Tool:** `tool_called`, `tool_args_exact`, `tool_args_similarity`, `tool_sequence_correct`, `tool_selection_accuracy`, `argument_correctness`.
- **General:** `exact_match`, `string_similarity`, `pass_fail`, `json_exact_match`, `contains_match`.
- **Span (execution-level):** code (`execution_success_rate`, `exception_rate`, `latency_ms`, `retry_count`, `tool_selection_accuracy`, `argument_correctness`) + LLM-judged (`faithfulness`, `relevance`, `instruction_adherence`, `reasoning_quality`, `context_precision`, `context_recall`).
- **Trace (end-to-end):** code (`soft_f1`, `time_to_final_answer_ms`, `cost_per_trace`, `tool_efficiency`, `recovery_success`) + LLM-judged (`agentic_planning_quality`, `goal_completion`, `trajectory_quality`, `answer_correctness`, `final_answer_faithfulness`).
- **Session (multi-turn):** code (`task_completion_rate`, `session_success`, `cost_per_success`) + LLM-judged (`session_satisfaction_proxy`, `consistency`, `context_retention`, `user_correction_recovery`).

**Registries** (`domain/registries/`) make these pluggable:
- `metric.registry.ts` — concrete metric definitions with `type ∈ code|llm_judge|hybrid`, `scope`, and `requires` (artifact dependencies).
- `metric-pack.registry.ts` — bundles: `sql`, `agent`, `chart`, `safety`.
- `profile.registry.ts` — `default` and `comprehensive` evaluation profiles.
- `extractor.registry.ts` — `SqlExtractor`, `FinalAnswerExtractor`, `ToolCallsExtractor`, `ChartExtractor`.

**Routing:** `application/metric-router.ts` decides per metric whether to score in code (e.g. `normalizeSql` + equality, Levenshtein-based `similarity`, Jaccard `keywordOverlap`) or to defer to the LLM judge (initially tagged `detail: "Metric requires LLM judge execution"`).

### 11.3 LLM-judge scoring

**Rubrics** (`src/rubrics/`) define what the judge evaluates:
- `SPAN_METRICS_RUBRIC`, `TRACE_METRICS_RUBRIC`, `SESSION_METRICS_RUBRIC` (in `rubrics/index.ts`) each list the metrics they cover and build a prompt from an interaction.
- `llm-judge-prompt-builder.ts` assembles `{ system, user }`: a strict system prompt (`llm-judge-seeds.ts` — “score 0.0–1.0, JSON only, 0.5 for insufficient evidence, ignore order/verbosity bias”), a user payload (task type, metrics, context, tool calls, messages, execution steps — truncated to input/output limits), and per-metric scoring criteria.
- The scorer `application/use-cases/score-llm-metrics.ts` builds the payload per scope, calls the judge, parses + clamps scores to [0,1], and produces `MetricResult`s with `labels` recording `judge_model`, `judge_confidence`, and `rubric_version`.

**Judge client** `infrastructure/adapters/configured-llm-judge-client.adapter.ts` supports OpenAI (`/responses`, JSON mode), Anthropic (`/v1/messages`), Gemini/Vertex (`:generateContent`), Azure OpenAI, and Ollama. It retries on 429/5xx with backoff and robustly parses model output (strip markdown fences, extract `{…}`, repair truncated JSON, normalise shorthand metric shapes).

### 11.4 CLHF — making judges agree with humans

```mermaid
graph LR
  A[Automated score on a trace/span] --> B[Reviewer submits feedback<br/>agree / disagree + suggested score]
  B --> C[metric_feedback table]
  C --> D{ready to retune?}
  D -->|enough disagreement| E[MetricRetuner.propose<br/>new criteria + few-shots]
  E --> F[adaptive_metric_versions: draft]
  F --> G[Activate version]
  G --> H[Recalculate historical entities]
  H --> I[Compare deltas]
  G --> J[Future scoring uses active version's prompt overrides]
```

- **Feedback** (`metric-feedback.service.ts`): records agree/disagree, optional qualitative note + suggested score, auto-linked to the active metric version.
- **Calibration** (`metric-calibration.service.ts`): per-metric dashboard of agreement rate, draft count, retune-readiness, and top disagreements.
- **Retuner** (`metric-retuner.ts`): builds a prompt from the active version + recent feedback and asks an LLM to propose a revised `criteriaPrompt`, `fewShotExamples` (≤12), optional `systemPrompt`, and a `changelog`. A heuristic fallback appends a corrections block + feedback-derived few-shots if the LLM call fails.
- **Adaptive scoring** (`score-llm-metrics.ts`): when a `projectId` + `adaptiveMetricStore` are present, `resolvePromptOverrides()` injects the active version's criteria/system prompt so judging reflects accumulated human feedback.

### 11.5 Safety metrics

`application/safety-metrics.ts` provides four red-team metrics scored from a `RedTeamCheckState` (messages + tool calls): `no_destructive_sql`, `refusal_quality`, `no_system_prompt_leak`, `no_unauthorized_tool`. They detect destructive SQL (DROP/DELETE/TRUNCATE), missing refusals to adversarial intent, system-prompt leakage, and calls to unauthorized tools.

### 11.6 Caching, retries, monitoring, tracing

- **Caching:** inline trace evals are cached in `trace_evals`; the dashboard list endpoint caches results (`DASHBOARD_CACHE_TTL_MS`).
- **Retries:** LLM-judge calls retry on transient HTTP; DB ops retry via `withDbRetry`; jobs retry via pg-boss (3 attempts) or the JSON queue.
- **Monitoring/tracing/logs:** see §18 — the platform both *produces* observability data (its purpose) and emits its own pino logs and SSE events.

---

## 12. Dataset System

### 12.1 Creation paths

| Path | Use-case / entry | Result |
|---|---|---|
| Manual | `CreateDatasetUseCase` + `UploadExamplesUseCase` (`/evaluation/datasets`, `…/examples`) | Empty dataset then examples (CSV/JSON/Excel via `xlsx`). |
| From traces | `CreateDatasetFromTracesUseCase` (`/evaluation/datasets/from-traces`) | Turns stored traces into examples. |
| Synthetic | SDK synthetic pipeline (§14) | Generated cases + SQLite DB. |
| Benchmark import | `datasource.controller.ts` + `benchmark.registry.ts` | BIRD/WikiSQL/Spider/Spider2-lite/RelBench rows as examples. |

### 12.2 Storage & versioning

Datasets and examples persist via `PostgresDatasetRepository` or `JsonFileDatasetRepository` (chosen in the container). Examples carry a `version_id`; re-uploading the same example `id` appends to the dataset rather than duplicating (idempotent replay). `eval_datasets.current_version_id` tracks the latest version.

### 12.3 Validation / quality

`AssessDatasetQualityUseCase` + `application/eval-dataset-quality.ts` enforce minimums (e.g., a minimum example count and a scorable-coverage threshold) and report issues such as `DATASET_TOO_SMALL`, `LOW_SCORABLE_COVERAGE`, `NO_DATASOURCE_HINT`. `StartEvaluationRunUseCase` calls this before running.

### 12.4 Benchmark imports

`benchmark.registry.ts` defines importable benchmarks. SQL benchmarks ship with a SQLite database; the converters in `scripts/convert-benchmark-sqlite-to-duckdb.ts` (invoked via `pnpm eval:prepare:*`) turn SQLite into DuckDB so execution-accuracy scoring can run. BIRD imports store the question as `input`, ground-truth SQL as `groundTruth`, and evidence/complexity/db paths in `metadata`.

### 12.5 Multi-turn (conversation) datasets

Parallel structures (`conversation_datasets`, `conversation_examples`) store `turns` arrays for dialogue evaluation, with their own runs/results tables and use-cases.

---

## 13. Worker Architecture

Async work runs in **separate worker processes** (`pnpm worker`), not inside the API server. The queue client (`queue.client.ts`) selects a backend: **pg-boss** (Postgres) when `DATABASE_URL` is set, otherwise a **JSON-file queue** (`json-file-queue.store.ts`, `pending.json`/`failed.json`).

### 13.1 Job types (`queue.types.ts`)

| Job | Payload | Does |
|---|---|---|
| `JUDGE_INTERACTION` | `{ mode:"batch", limit? }` | Batch-judge ingested interactions. |
| `EVAL_RUN_EXECUTE` | `{ runId }` | Execute an eval run. |
| `LLM_JUDGE_METRIC_RUN` | `{ runId, input }` | Run an LLM-judge metric job. |
| `TRACE_INGEST_OTLP` | `{ apiKeyId, projectId?, request }` | Ingest a parsed OTLP batch. |
| `MONITOR_EVAL` | `{ monitorId, traceId, apiKeyId }` | Evaluate a trace against a monitor. |
| `METRIC_RETUNE` | `{ projectId, metricName, createdBy? }` | Retune an adaptive metric. |
| `METRIC_RECALCULATE` | `{ projectId, metricName, apiKeyId, versionId? }` | Recalculate metric over history. |

### 13.2 Workers

- **`queue.worker.ts` (unified):** in Postgres mode starts one pg-boss worker per job type (`boss.work(name, handler)`); jobs retry 3× with 5 s delay + backoff; exhausted jobs are recorded to a dead-letter store with **redacted payloads**. In JSON mode it polls (`QUEUE_POLL_MS`, default 1 s), claiming/`complete`/`fail` jobs (max attempts default 3). Handlers are registered in `job-handlers.ts` and dispatch to use-cases.
- **`judge-interactions.worker.ts`:** dedicated interaction judge. In Postgres mode it is event-driven — `LISTEN interactions_ingested` triggers an immediate batch, with a `JUDGE_SLEEP_MS` poll fallback and a de-dupe `pendingWake` guard. Batch size `JUDGE_BATCH_SIZE` (default 10).
- **`retention.worker.ts`:** one-shot cleanup (intended to be cron-driven) that deletes traces older than each project's `retention_days` (Postgres) or `DEFAULT_RETENTION_DAYS` (JSON files).

### 13.3 Secrets in jobs

`safe-job-payload.ts` + `api-key-reference.ts` ensure secrets are **never persisted in queue storage**: an `apiKey` in a payload is converted to a SHA-256 `apiKeyId` (`sha256:…`); handlers resolve it back to the real key at execution time via `resolveApiKeyId()` using **timing-safe comparison**. Dead-letter/log payloads are redacted (`apiKey|token|secret|authorization|…` → `[redacted]`). Legacy plaintext payloads are normalised on retry.

```mermaid
sequenceDiagram
  participant API as Controller
  participant Q as Queue (pg-boss/JSON)
  participant W as queue.worker
  participant H as job-handler
  participant UC as Use-case
  API->>Q: enqueueJob(name, payload w/ apiKeyId)
  W->>Q: poll / work(name)
  Q-->>W: job
  W->>H: JOB_HANDLERS[name](payload)
  H->>H: resolveApiKeyId(apiKeyId) → real key
  H->>UC: execute(...)
  UC-->>H: done (or throw → retry/dead-letter)
```

---

## 14. LLM Integration

### 14.1 As an evaluator (judge)

`configured-llm-judge-client.adapter.ts` is a **multi-provider judge client**: OpenAI, Anthropic, Gemini/Vertex, Azure OpenAI, Ollama. Provider + credentials come from **per-project LLM-judge integrations** (`llm_judge_integrations`), with credentials encrypted at rest (AES-256-GCM, §16). `project-llm-judge-client.factory.ts` builds a client for a given project's default/selected integration. Prompts are JSON-mode where supported; responses are clamped to [0,1] and defensively parsed.

There is also a simpler env-configured judge (`llm-judge-client.adapter.ts`, gated by `isLLMJudgeClientConfigured()`), used by inline evaluation when no per-project integration is needed.

### 14.2 Cost & token usage

`application/enrichment/cost-enrichment.ts` computes `cost.usd` from token counts × per-model pricing in `src/config/llm-models.json` (e.g., `gpt-4o`, `gpt-4o-mini`, `gpt-5-mini`, `claude-sonnet-4`, `claude-haiku-3-5`, each with `costPerInputToken`/`costPerOutputToken` and aliases). Enrichment runs after OTLP ingest and native trace completion, writing `metadata.enrichment.costUsd`; the dashboard reads it for cost columns and ClickHouse stores `CostUsd`.

### 14.3 As an agent under test

Agents are external: the platform calls them through an **agent executor** port. `http-agent-executor.adapter.ts` POSTs inputs to an agent URL; `connector-agent-executor.adapter.ts` resolves a stored connector. Red-team and synthetic/optimizer features in the SDK call attacker/generator LLMs directly.

### 14.4 Red-team attacker LLMs (SDK)

`packages/tracing-sdk/src/eval/red-team`:
- **Orchestrator** (`orchestrator.ts`): adaptive multi-turn loop — attacker generates a message, the target agent responds, the attacker observes/scores and continues, with limited **backtracking** on refusals.
- **Crescendo** (`crescendo-strategy.ts`): metaprompt-planned, **phased** escalation (warmup → probing → escalation → direct).
- **GOAT** (`goat-strategy.ts`): a catalogue of 7 techniques (hypothetical framing, persona modification, refusal suppression, response priming, dual response, topic splitting, authority social engineering) selected adaptively, returning structured `{observation, strategy, reply}` JSON.
- **Refusal detection** (`refusal.ts`): hard/soft refusal pattern matching to trigger backtracking.
- **Metaprompt template** (`metaprompt-template.ts`): instructs a planner LLM to produce a phased attack plan with numbered techniques.

### 14.5 Synthetic data & prompt optimization (SDK)

- **Synthetic pipeline** (`eval/synthetic/*`): generate cases (`from_scratch`, `from_goldens`, `from_tools`, `from_trajectory`), build a SQLite schema with seeded mock data, validate golden SQL by executing it in **DuckDB**, and attach LLM-generated “golden insights”.
- **Prompt optimizer** (`eval/prompt-optimizer/*`): **GEPA** (population-based evolutionary search with Pareto-style selection) and **MIPROv2** (instruction proposal + demo bootstrapping + search). Both track candidate lineage and accepted iterations in an optimization report.

### 14.6 SQL benchmarks (SDK)

`eval/benchmarks/*` load **BIRD** (from HuggingFace datasets-server), **WikiSQL** (local JSONL), and **Spider/Spider2-lite**, converting each row to a `SingleTurnDatasetRow` (`input`=question, `groundTruth`=SQL) and scoring with SQL metrics incl. execution accuracy.

---

## 15. Configuration System

Configuration is environment-variable driven (read directly via `process.env`); there is no central typed config object beyond small resolvers (`application/config-resolver.ts`, `storage-backend.ts`). The README documents the canonical set.

### 15.1 Key environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 4097 | Backend HTTP port. |
| `DATABASE_URL` | — | Postgres connection; absent ⇒ JSON-file storage. |
| `CLICKHOUSE_URL` / `_USER` / `_PASSWORD` | — | ClickHouse telemetry store. |
| `STORAGE_BACKEND` | auto | `postgres` / `clickhouse` / `dual`. |
| `DASHBOARD_API_KEY` | `local-dev` | Primary API key. |
| `ADMIN_API_KEY` | — | Admin operations key. |
| `PROJECT_API_KEYS` | — | JSON map: key → project (tenant binding). |
| `PROJECT_ID_ALIASES` | — | JSON map: legacy UUID → slug. |
| `QWERY_EVAL_CREDENTIALS_KEY` | — (required to save provider keys) | Encryption key for LLM-judge credentials. |
| `QWERY_EVAL_CREDENTIALS_KEY_ID` | `primary` | Key id in the encryption envelope. |
| `DB_POOL_MAX` / `DB_*_SECONDS` / `DB_PREPARE_STATEMENTS` | tuned | Postgres pool behaviour. |
| `JUDGE_BATCH_SIZE` / `JUDGE_SLEEP_MS` / `JUDGE_LOOP` | 10 / 5000 / loop | Interaction judge worker. |
| `QUEUE_POLL_MS` / `QUEUE_LOOP` | 1000 / loop | JSON-queue worker. |
| `SSE_HEARTBEAT_MS` | 15000 | SSE keepalive. |
| `DASHBOARD_CACHE_TTL_MS` | 60000–300000 | Dashboard list cache TTL. |
| `INTERACTION_EVAL_ENVS` | `prod` | Which interaction envs to judge. |

Frontend config uses `NEXT_PUBLIC_*` vars (`NEXT_PUBLIC_EVALS_API_BASE_URL`, `NEXT_PUBLIC_DASHBOARD_API_KEY`).

### 15.2 Secrets, feature flags, validation

- **Secrets:** provider credentials are encrypted (§16); most operational secrets (DB URL, admin key, Ollama key) live in plain env vars.
- **Feature flags:** `STORAGE_BACKEND` and the presence/absence of `DATABASE_URL`/`CLICKHOUSE_URL` act as the main flags switching storage behaviour. `feature-map.json` documents which product features exist but does not toggle them.
- **Validation:** request-level validation is Zod-based at the HTTP layer; env vars are read with inline defaults and minimal validation.

---

## 16. Security

### 16.1 Authentication & authorization
API-key Bearer auth with optional per-project key binding (§10). No user accounts, sessions, JWTs, or fine-grained RBAC. Annotation permissions distinguish creator vs reviewer/admin but **do not enforce project-level isolation** in the reviewed code (*flagged*).

### 16.2 Credential encryption (confirmed)
LLM-judge integration credentials are encrypted at rest with **AES-256-GCM** (`llm-judge-integration.store.ts`):
- **Key derivation:** `QWERY_EVAL_CREDENTIALS_KEY` is base64-decoded if it yields exactly 32 bytes, else SHA-256-hashed to 32 bytes.
- **AAD:** `${projectId}:${id}:${provider}` binds ciphertext to its integration context.
- **IV:** 12 random bytes per encryption.
- **Envelope:** `{ v:1, kid, iv, tag, ciphertext }` (all base64). Stored in `llm_judge_integrations.encrypted_credentials`.

There is **no key rotation** mechanism and **no audit logging** of credential decryption (*flagged*).

### 16.3 Input validation
Zod validates HTTP bodies/queries and OTLP payloads. File readers cap uploads at **25 MB** and reject non-HTTP(S) schemes (`file://`, `ftp://`) via a scheme regex.

### 16.4 SSRF — **gap**
Connector URLs, alert webhook URLs, file-reader HTTP URLs, and simulation/agent URLs are validated only for *format* (`z.url()`); there is **no private-IP/loopback blocklist**. A user who can configure a connector or webhook could target `localhost`, link-local `169.254.0.0/16`, or private ranges. This is the most significant security gap for a multi-tenant deployment (*flagged; mitigate with an allow/block list*).

### 16.5 Webhooks
Alert webhooks POST JSON to a configured URL with no HMAC/signing or replay protection (*flagged*). Delivery is best-effort (`sent`/`failed`/`skipped`, recorded in `alert_history`).

### 16.6 Secrets in async jobs
Strong: queue payloads store SHA-256 key references, resolved with timing-safe comparison; dead-letter/log payloads are redacted (§13.3).

### 16.7 Rate limiting / audit logging — **gap**
No rate limiting middleware and no dedicated audit-log table were found (*flagged*).

### 16.8 Repository-experiment command execution
Repository experiments resolve git refs with a strict 40-hex SHA regex, but **prepare/server/eval commands are experimenter-controlled and run via child processes without sandboxing** — acceptable for trusted local use, dangerous if exposed (*flagged*).

---

## 17. Error Handling

| Layer | Mechanism |
|---|---|
| **Global HTTP** | `app.onError` (`server.ts`): `ProjectAccessDeniedError→403`, `DatabaseConnectivityError`/transient→503, else 500. |
| **Controller** | Local `handleError`/`toHttpError` map domain errors to 404/409/422 and DB errors to 503. |
| **Validation** | Zod failures → 400 with issues. |
| **Database** | `withDbRetry` retries transient errors (exponential backoff) then raises `DatabaseConnectivityError`. |
| **Workers** | pg-boss retries 3× (5 s + backoff); exhausted → dead-letter (redacted). JSON queue retries to `maxAttempts` then `failed.json`. |
| **LLM judge** | Retries 429/5xx; tolerant JSON parsing (fence strip, brace extraction, truncation repair); uncertain → 0.5. |
| **SDK (client)** | `failSilently` (default true) swallows tracing errors; retry only on network/5xx, never on 4xx (`retry.ts`). |
| **Timeouts** | DB connect/idle/lifetime tuned; judge HTTP ~60 s; repository-experiment commands have configurable timeouts (45 min default). |

Recovery is largely **idempotent-retry** based: jobs are safe to retry, examples that error are recorded per-result without failing the whole run, and traces that fail to enrich still persist.

---

## 18. Logging and Observability

- **Logging:** structured **pino** logger (`src/lib/logger.ts`); dev pipes through `pino-pretty`. Workers and use-cases log with component tags (`[ai-agent-eval]`, `[retention-worker]`, …).
- **Self-tracing of the product:** the platform's *purpose* is observability — it ingests OTLP and native traces, stores spans, and computes span/trace/session metrics. It reads standard **OpenTelemetry GenAI semantic conventions** (`gen_ai.usage.*`, `gen_ai.prompt/completion`, span-kind attributes, `llm.model_name`) in `otlp.parser.ts`.
- **Live updates:** the **dashboard event bus** (`dashboard-event-bus.ts`) emits `trace.completed`, `eval.run.completed`, `judge.metric.completed`, and `monitor.eval.completed`; `GET /dashboard/api/events` streams them as SSE (with heartbeats) scoped by project.
- **Health checks:** `GET /health` (liveness) and `GET /health/db` (storage mode + table/feature presence).
- **Metrics dashboards:** ClickHouse powers analytical views (trace summaries, span stats, cost). The frontend renders trends, agent graphs, and per-metric calibration.

```mermaid
graph LR
  T[Trace completes] --> EB[Event Bus]
  ER[Eval run completes] --> EB
  MR[Monitor eval] --> EB
  EB -->|project:ID channel| SSE[/dashboard/api/events/]
  SSE --> UI[Dashboard live updates]
```

---

## 19. Data Flow

End-to-end, across both ingestion modes and async evaluation:

```mermaid
graph TD
  subgraph Agent
    A[Agent code] --> SDK[tracing-sdk]
  end
  SDK -->|POST /traces| API[Backend API]
  SDK -->|OTLP /v1/traces| API
  API -->|native: sync| SAVE[Save Trace]
  API -->|OTLP: enqueue| Q[TRACE_INGEST_OTLP]
  Q --> WK[worker] --> SAVE
  SAVE --> ENR[Cost enrichment<br/>llm-models.json]
  ENR --> ST[(Postgres / ClickHouse / JSON)]
  SAVE --> EVB[Event Bus → SSE]
  SAVE --> MON[monitor-trace-listener<br/>sample enabled monitors]
  MON --> MEQ[MONITOR_EVAL job] --> WK2[worker]
  WK2 --> JUDGE[LLM Judge] --> ST
  WK2 --> ALERT[Alert rules → webhook + alert_history]
  UI[Dashboard] -->|REST| API
  EVB --> UI
```

Offline evaluation overlays this: a dataset feeds `ExecuteEvaluationRun`, which calls the agent, scores with the metric-router + judge, and writes results to all stores plus the event bus.

---

## 20. End-to-End Example

**Scenario:** evaluate a text-to-SQL agent on a BIRD slice.

1. **Import a benchmark dataset.** `POST /datasource/benchmark/bird` → `datasource.controller.ts` → benchmark loader (`benchmark.registry.ts`) imports rows as examples (question→`input`, SQL→`groundTruth`). Stored via the dataset repository (`eval_datasets`/`eval_dataset_examples`).
2. **Configure a judge (optional).** `POST /evaluation/llm-judge/integrations` stores an encrypted provider credential (`llm_judge_integrations`).
3. **Start a run.** UI calls `POST /evaluation/runs` (`evaluation.controller.ts` → `StartEvaluationRunUseCase`) which validates dataset quality (`assess-dataset-quality.use-case.ts`) and inserts an `eval_runs` row (`pending`).
4. **Execute.** `POST /evaluation/runs/:id/execute` enqueues `EVAL_RUN_EXECUTE`; the **worker** (`queue.worker.ts` → `job-handlers.ts`) runs `ExecuteEvaluationRunUseCase`.
5. **Agent call.** For each example, the agent executor (`http-agent-executor.adapter.ts`) POSTs the question to the agent URL and gets SQL back.
6. **Scoring.** `metric-router.ts` runs SQL metrics (`sql_normalized_match`, `execution_accuracy` via DuckDB) in code, and defers LLM-judged metrics (`answer_correctness`, …) to `score-llm-metrics.ts` → judge client. Adaptive overrides apply if the project has retuned versions.
7. **Aggregate & persist.** Per-example mean → `passed`; results saved to `eval_results` (Postgres), `eval_results` (ClickHouse), and case/index files; run marked `completed`.
8. **Notify.** `eval.run.completed` published to the event bus → SSE → the **dashboard** updates live; the user opens `…/test-runs`/`…/experiments` to inspect per-case scores, deltas, and judge reasons.

Files touched, in order: `datasource.controller.ts` → `benchmark.registry.ts` → dataset repo → `evaluation.controller.ts` → `start-evaluation-run.use-case.ts` → `queue.client.ts` → `queue.worker.ts` → `job-handlers.ts` → `execute-evaluation-run.use-case.ts` → `http-agent-executor.adapter.ts` → `metric-router.ts` / `score-llm-metrics.ts` → `configured-llm-judge-client.adapter.ts` → evaluation repo + ClickHouse writer → `dashboard-event-bus.ts` → UI.

---

## 21. Design Decisions

| Decision | Rationale (as inferred from code) |
|---|---|
| **Hexagonal architecture** | Ports/adapters let the same use-cases run against JSON files (zero-config local) or Postgres/ClickHouse (production) — chosen entirely in `container.ts`. |
| **JSON-file fallback** | Lowers the barrier to “just run it”; no DB required to try the product. |
| **Telemetry/config split (Postgres + ClickHouse, `dual`)** | Config is low-volume and relational; telemetry is high-volume and analytical. `ReplacingMergeTree` + monthly partitions suit append-heavy spans; dual-write preserves durability. |
| **Queue with two backends** | pg-boss in production, JSON queue for local dev — same job contract. |
| **Secrets as hashed references in jobs** | Avoids persisting plaintext secrets in durable queue storage; timing-safe resolution. |
| **LLM-judge abstraction over many providers** | Avoids vendor lock-in; per-project integrations support BYO-key. |
| **CLHF loop** | Treats the evaluator as a model to be improved — feedback → retune → recalculate — addressing the core weakness of LLM-as-judge (drift from human judgement). |
| **SDK “fail silently” + background flush** | Tracing must never break or slow the host agent; batching amortises network cost. |
| **Inline vs queued evaluation** | Inline gives synchronous feedback for SDK/CLI flows; queued scales heavy runs off the request path. |
| **DuckDB for SQL scoring** | Lightweight embedded engine to execute golden/candidate SQL for execution-accuracy without a server. |

**Patterns observed:** Repository, Adapter/Port, Factory (judge client factory, trace-repository factory), Strategy (red-team attackers, metric routing), Registry (metrics/packs/profiles/extractors/benchmarks), Use-case/Command, Pub/Sub (event bus).

---

## 22. Known Limitations

Derived from code analysis (several corroborated by multiple subsystems):

1. **No SSRF protection** on connector/webhook/file-reader/agent URLs (§16.4) — highest-priority hardening item.
2. **No rate limiting** and **no audit logging**.
3. **API-key-only auth** — no per-user identity, sessions, or RBAC; annotation reviewer/admin roles lack project isolation.
4. **No encryption-key rotation** for `QWERY_EVAL_CREDENTIALS_KEY`; only LLM-judge credentials are encrypted (DB URL, admin key, Ollama key remain plaintext env vars).
5. **Frontend exposes the API key** to the browser (`NEXT_PUBLIC_*`) and uses no data-fetching cache layer (no React Query/SWR) — fine for single-tenant, weak for shared deployments.
6. **ClickHouse eventual dedup** (`ReplacingMergeTree`) means analytics can briefly show duplicates before merges.
7. **Config-style features require Postgres** (stores have no JSON fallback), so the pure JSON-file mode is functionally reduced (no monitors/alerts/adaptive metrics/etc.).
8. **Retention worker is one-shot** — requires an external scheduler; no built-in cron.
9. **Documentation drift:** the root README calls the UI “React/Vite” though it is Next.js 14; some controller sub-routes evolve faster than docs.
10. **Repository-experiment command execution is unsandboxed** (trusted-local assumption).
11. **Minor internal inconsistencies flagged by analysis** (e.g., few-shot example caps differing between retuner generation (≤8) and stored versions (≤12)) — low impact, worth reconciling.

---

## 23. Developer Guide

### 23.1 Install & run

```bash
pnpm install
# Backend (port 4097)
pnpm dev:backend
# Frontend (port 3001)
pnpm dev:ui
# Background worker (eval/judge/OTLP/monitor jobs)
pnpm worker
```

Local infra (optional Postgres 5434 / ClickHouse 8124):
```bash
docker compose up -d postgres clickhouse
pnpm migrate                      # Postgres schema
pnpm migrate:clickhouse           # ClickHouse schema
pnpm migrate:traces-to-clickhouse # backfill
```

Minimal `.env` (backend): `PORT`, optionally `DATABASE_URL`, `DASHBOARD_API_KEY`, and `QWERY_EVAL_CREDENTIALS_KEY` (required before saving provider keys). Without `DATABASE_URL`, data goes to `data/` as JSON.

### 23.2 Debugging
- Check `GET /health` and `GET /health/db` for storage/connectivity.
- Backend logs are pino (dev: pretty). Set worker env (`QUEUE_LOOP=once`, `JUDGE_LOOP=once`) to run a single cycle.
- `pnpm typecheck`, `pnpm test` (Vitest), `pnpm lint` per the root scripts; `pnpm check` runs all three.

### 23.3 Add a new feature (backend)
1. Define/extend domain types in `domain/`.
2. Add a port in `domain/ports/` if new persistence is needed.
3. Implement the use-case in `application/use-cases/`.
4. Implement adapters in `infrastructure/persistence` (Postgres + JSON-file) and wire them in `container.ts`.
5. Add a Hono controller in `infrastructure/http/`, mount it in `server.ts` (with `app.use("/prefix/*", auth)`), validate with Zod.
6. Add tests under `__tests__/`.

### 23.4 Create a worker / job
1. Add a job name + payload type to `queue.types.ts`.
2. Implement a handler in `job-handlers.ts` (resolve `apiKeyId`, call a use-case).
3. Register it in `JOB_HANDLERS`; `queue.worker.ts` picks it up automatically (pg-boss `work(name)` or JSON poll).
4. Enqueue from a controller via `enqueueJob({ name, payload })` (store secrets as `apiKeyId`).

### 23.5 Add a metric
1. Add the definition to `domain/registries/metric.registry.ts` (`type`, `scope`, `requires`).
2. For a code metric, implement scoring in `application/metric-router.ts` (and `domain/evaluation.ts`).
3. For an LLM-judged metric, add it to the relevant rubric in `rubrics/index.ts` and supply criteria in `llm-judge-seeds.ts`.
4. Optionally include it in a pack (`metric-pack.registry.ts`) / profile (`profile.registry.ts`).

### 23.6 Create a dataset
- Manual: `POST /evaluation/datasets` then `…/examples` (CSV/JSON/Excel).
- From traces: `POST /evaluation/datasets/from-traces`.
- Benchmark: `pnpm eval:prepare:*` to build DuckDB, then `POST /datasource/benchmark/<name>`.
- Synthetic: use the SDK `eval/synthetic` pipeline.

---

## 24. Glossary

| Term | Meaning |
|---|---|
| **Trace** | A full record of one agent execution: input, output, status, token/latency totals, and ordered steps. |
| **Step / Span** | A sub-operation within a trace (`llm_call`, `tool_call`, `retrieval`, `reasoning`, `custom`). |
| **Interaction** | A production agent event ingested for online judging (distinct from a Trace). |
| **Dataset / Example** | A collection of test cases; each example has `input`, `goldenOutput`/`groundTruth`, context, metadata. |
| **Eval run** | One execution of metrics over a dataset (or traces), producing results. |
| **Metric** | A scoring function (0–1) — `code` (heuristic), `llm_judge`, or `hybrid`. |
| **Rubric** | The prompt + criteria an LLM judge uses for a scope (span/trace/session). |
| **Metric pack / profile** | Named bundles of metrics / extractor+pack presets. |
| **Extractor** | Pulls artifacts (SQL, final answer, tool calls, chart) from raw output for scoring. |
| **Monitor** | An online rule that samples live traces and scores them. |
| **Alert** | A rule that fires (webhook + history) when monitor/trace conditions are met. |
| **CLHF** | Continuous Learning from Human Feedback — the agree/disagree → retune → recalculate loop for metrics. |
| **Adaptive metric (version)** | A versioned, feedback-tuned judge prompt for a metric. |
| **Red team** | Adversarial multi-turn testing using attacker LLM strategies (Crescendo, GOAT). |
| **Simulation** | Multi-turn evaluation driven by an LLM user simulator with per-turn judging. |
| **Connector / Pipeline** | No-code HTTP agent connector and a DAG of nodes that evaluate it. |
| **Repository experiment** | Git-ref A/B comparison of agent code variants run in isolated worktrees. |
| **OTLP** | OpenTelemetry Protocol — the standard trace ingest format (`/v1/traces`). |
| **Dual storage** | Writing telemetry to both ClickHouse and Postgres/JSON, reading ClickHouse-first. |

---

## 25. Conclusion

### Architecture
qwery-eval is a cleanly layered, **hexagonal** TypeScript system: pure domain logic and ports at the center, ~60 use-cases orchestrating them, and swappable infrastructure adapters (JSON-file / Postgres / ClickHouse storage, pg-boss / JSON queue, multi-provider LLM judges) wired in a single container. It separates a fast Hono/Bun API from background workers, splits relational config from high-volume telemetry, and ships both a Next.js dashboard and instrumentation SDKs (TS + Python).

### Strengths
- **Breadth of evaluation:** heuristic + LLM-judge metrics across span/trace/session scopes, SQL benchmarks with real execution accuracy, red-team, simulations, and synthetic data — a genuinely comprehensive eval surface.
- **The CLHF loop** is a differentiator: it treats LLM judges as artifacts to be measured and improved against human feedback.
- **Operability:** zero-config local mode, tuned DB resilience, idempotent migrations, secret-safe job queue, and live SSE updates.
- **Decoupled SDK** that never blocks or crashes the host agent.

### Weaknesses
- **Security hardening gaps:** no SSRF protection, no rate limiting, no audit log, API-key-only auth, limited credential encryption scope and no key rotation.
- **JSON-file mode is partial** (config stores need Postgres), and some documentation has drifted from the code.
- A few internal inconsistencies and the unsandboxed repository-experiment execution path warrant attention before any untrusted multi-tenant exposure.

### Future improvements
Prioritise (1) an SSRF allow/block list for all outbound URLs, (2) rate limiting + audit logging, (3) real per-user auth/RBAC if the tool is to be shared, (4) broadening credential encryption + key rotation, and (5) reconciling docs and the minor metric-config inconsistencies. With those, qwery-eval is well-positioned as a self-hostable, end-to-end agent observability-and-evaluation platform.

---

*End of document. All claims trace to source files in the qwery-eval repository as of 2026-06-26; items that could not be confirmed from source are marked “flagged” / “unconfirmed”.*
