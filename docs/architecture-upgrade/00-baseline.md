# Phase 0 — Baseline Architecture

> Captured before the production-shaped upgrade (queue, split storage, OTel, auth).
> Last updated: 2026-06-17.
>
> **Note (2026):** Auth and integrator keys were later upgraded — see [integrator-auth.md](../integrator-auth.md). References to `DASHBOARD_API_KEY` / `local-dev` below describe the pre-migration baseline only.

## Summary

`evals` is a local-first LLM observability and evaluation stack:

| Component | Role |
|---|---|
| `packages/tracing-sdk` | Agent-side SDK — batches trace writes, eval helpers, red-team runner |
| `apps/ai-agent-eval` | Hono/Bun backend (port **4097**) — traces, dashboard API, evaluation, pipelines |
| `apps/ai-agent-eval-ui` | Next.js dashboard (port **5090** / **3001** in dev) — proxies API calls to backend |

Agents never call the backend directly. They use `@evals/tracing-sdk`, which flushes trace steps in the background via a `FlushWorker`.

---

## Current data flow

```
┌─────────────┐     Bearer API key      ┌──────────────────────┐
│ Your Agent  │ ──► tracing-sdk ───────►│ POST /traces         │
│             │     (FlushWorker queue) │ POST /traces/:id/…   │
└─────────────┘                         └──────────┬───────────┘
                                                   │
                     ┌─────────────────────────────┼─────────────────────────────┐
                     │                             ▼                             │
                     │              ┌──────────────────────────┐                   │
                     │              │   ai-agent-eval (Hono)   │                   │
                     │              │   container.ts wiring    │                   │
                     │              └──────────┬───────────────┘                   │
                     │                         │                                   │
         ┌───────────┴──────────┐   ┌──────────┴──────────┐   ┌──────────────────┴──┐
         │ Postgres (optional)  │   │ JSON files (fallback)│   │ In-memory / JSON-only│
         │ DATABASE_URL set     │   │ apps/ai-agent-eval/  │   │ stores               │
         │                      │   │ data/                │   │                      │
         │ traces, datasets,    │   │ traces/, single-turn/,│   │ red team runs        │
         │ eval runs, prompts,  │   │ multi-turn/, benchmark/│   │ (process memory)     │
         │ interactions, …      │   │ pipelines/, llm-judge/ │   │ annotations (JSON)   │
         └──────────────────────┘   └──────────────────────┘   └──────────────────────┘
                                                   ▲
┌─────────────┐     no auth (reads)              │
│ ai-agent-   │ ──► GET /dashboard/api/* ──────────┘
│ eval-ui     │     GET /evaluation/*  (most routes)
└─────────────┘
```

### Trace write path (SDK → storage)

1. Agent calls `sdk.startTrace()` → blocking `POST /traces` (Bearer token = project API key).
2. Wrappers enqueue `POST /traces/:id/steps`, `POST /traces/:id/complete`, `POST /traces/:id/fail` via `FlushWorker`.
3. `container.ts` selects `PostgresTraceRepository` or `JsonFileTraceRepository` based on `DATABASE_URL`.
4. Traces are scoped by `apiKey` on every read/write.

### Evaluation path

1. UI or SDK calls `POST /evaluation/runs` → run record created (Postgres or JSON).
2. `POST /evaluation/runs/:id/execute` calls a live agent via `ConnectorAgentExecutorAdapter` (no-code pipeline connectors stored in JSON).
3. Results written to `evaluation-results.json` or Postgres `eval_results`.
4. Inline per-trace evals go to `data/traces/trace-evals/<traceId>.json` (always file-based).

### Red team path

1. `tracing-sdk` `redTeamSuite()` creates a run → `POST /evaluation/red-team/runs`.
2. Each turn → `POST /evaluation/red-team/runs/:id/turns`.
3. Scoring → `POST /evaluation/red-team/runs/:id/finalize` (inline rule-based checks).
4. Runs live in **`RedTeamRunStore` (in-memory)** — lost on server restart.

### Interaction / judge path

1. `POST /interactions/ingest-interactions` stores interaction events (Postgres or local JSON).
2. Separate process: `judge-interactions.worker.ts` polls in a **sleep loop** (`JUDGE_SLEEP_MS`, default 5s).
3. Postgres mode can `pg_notify` on ingest; worker still polls between batches.
4. Judge results → Postgres or `interaction-evals.json`.

---

## HTTP route groups and auth (today)

Legend: **Bearer** = `Authorization: Bearer <token>`; **Header** = `x-dashboard-api-key`; **None** = no request auth (may use server env key internally).

| Prefix | Auth | Notes |
|---|---|---|
| `GET /health` | None | Liveness |
| `GET /health/db` | None | Storage mode + DB reachability |
| `GET /` | None | Redirects to `/dashboard` |

### `/traces` — tracing write API

| Method | Path | Auth |
|---|---|---|
| `POST` | `/traces` | **Bearer** |
| `GET` | `/traces` | **Bearer** |
| `GET` | `/traces/:id` | **Bearer** |
| `POST` | `/traces/:id/steps` | **Bearer** |
| `POST` | `/traces/:id/complete` | **Bearer** |
| `POST` | `/traces/:id/fail` | **Bearer** |
| `GET` | `/traces/:traceId/annotations` | None |
| `POST` | `/traces/:traceId/annotations` | Soft (optional `x-user-id`, `x-user-role`, `x-dashboard-api-key`) |

### `/dashboard` — UI + read API

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/dashboard/` | None | Legacy HTML dashboard |
| `GET` | `/dashboard/api/traces` | **None** | Uses `DASHBOARD_API_KEY` from env, not request |
| `GET` | `/dashboard/api/traces/:traceId` | **None** | |
| `GET` | `/dashboard/api/projects` | **None** | |
| `POST` | `/dashboard/api/projects` | **None** | |
| `DELETE` | `/dashboard/api/projects/:projectId` | **None** | |

### `/evaluation` — datasets, runs, observability

Most routes use `DASHBOARD_API_KEY` from **server env** for data scoping — the client does not send a key.

| Method | Path | Auth |
|---|---|---|
| `POST` | `/evaluation/evaluate-traces` | None (server env key) |
| `POST` | `/evaluation/compute-observability-metrics` | None |
| `GET` | `/evaluation/observability-metrics` | None |
| `GET` | `/evaluation/traces/:traceId/eval` | None |
| `POST` | `/evaluation/datasets` | None |
| `GET` | `/evaluation/datasets` | None |
| `GET` | `/evaluation/datasets/:datasetId` | None |
| `PATCH` | `/evaluation/datasets/:datasetId` | None |
| `DELETE` | `/evaluation/datasets` | **Header** (`x-dashboard-api-key`) |
| `POST` | `/evaluation/datasets/:datasetId/examples` | None |
| `POST` | `/evaluation/datasets/from-traces` | None |
| `GET` | `/evaluation/test-runs` | None |
| `GET` | `/evaluation/runs` | None |
| `GET` | `/evaluation/runs/summaries` | None |
| `GET` | `/evaluation/runs/compare` | None |
| `GET` | `/evaluation/runs/:runId` | None |
| `GET` | `/evaluation/runs/:runId/results` | None |
| `GET` | `/evaluation/runs/:runId/benchmark-meta` | None |
| `POST` | `/evaluation/runs/preflight` | None |
| `POST` | `/evaluation/runs` | None |
| `POST` | `/evaluation/runs/:runId/execute` | None |
| `PATCH` | `/evaluation/runs/:runId` | None |
| `GET` | `/evaluation/benchmarks/runs` | None |
| `GET` | `/evaluation/benchmarks/runs/:runId/detail` | None |
| `POST` | `/evaluation/runs/:runId/execute-inline` | None |
| `POST` | `/evaluation/conversations/*` | Mixed; `DELETE …/datasets` requires **Header** |
| `POST` | `/evaluation/repository-experiments/*` | None (mounted under evaluation) |

### `/evaluation/llm-judge` — integrations + metric runs

| Method | Path | Auth |
|---|---|---|
| `GET/POST/PATCH/DELETE` | `/evaluation/llm-judge/integrations*` | None |
| `POST` | `/evaluation/llm-judge/metric-runs/estimate` | None |
| `POST` | `/evaluation/llm-judge/metric-runs` | None |
| `GET` | `/evaluation/llm-judge/metric-runs/:id` | None |
| `POST` | `/evaluation/llm-judge/metric-runs/:id/cancel` | None |

### `/evaluation` — no-code pipelines (connectors)

| Method | Path | Auth |
|---|---|---|
| `GET/POST/PATCH` | `/evaluation/connectors*` | None |
| `GET/POST/PATCH` | `/evaluation/pipelines*` | None |
| `GET` | `/evaluation/pipeline-runs*` | None |

### `/evaluation/red-team`

| Method | Path | Auth |
|---|---|---|
| `GET` | `/evaluation/red-team/scenarios` | None |
| `GET` | `/evaluation/red-team/checks` | None |
| `POST` | `/evaluation/red-team/run-inline` | None |
| `GET` | `/evaluation/red-team/runs` | None |
| `GET` | `/evaluation/red-team/runs/:id` | None |
| `POST` | `/evaluation/red-team/runs` | None |
| `POST` | `/evaluation/red-team/runs/:id/turns` | None |
| `POST` | `/evaluation/red-team/runs/:id/scenarios/:scenarioId/start` | None |
| `POST` | `/evaluation/red-team/runs/:id/finalize` | None |

### `/datasource` — benchmark imports

| Method | Path | Auth |
|---|---|---|
| `GET` | `/datasource/benchmark*` | None |
| `POST` | `/datasource/benchmark/*` | None |

### `/prompt-studio`

| Method | Path | Auth |
|---|---|---|
| `GET/POST` | `/prompt-studio/prompts*` | None |

### `/repositories` — experiment registry

| Method | Path | Auth |
|---|---|---|
| `GET/POST` | `/repositories/*` | None |

### `/alerts`

| Method | Path | Auth |
|---|---|---|
| `GET/POST/PATCH/DELETE` | `/alerts/*` | None |

### `/annotations`

| Method | Path | Auth |
|---|---|---|
| `GET/PUT/POST/PATCH/DELETE` | `/annotations/*` | Soft (optional headers; admin role for config) |

### `/interactions`

| Method | Path | Auth |
|---|---|---|
| `POST` | `/interactions/ingest-interactions` | None |

---

## Persistence modes

Controlled by `DATABASE_URL` in `container.ts`:

| Domain | Postgres (`DATABASE_URL` set) | JSON fallback (no `DATABASE_URL`) |
|---|---|---|
| Traces | `PostgresTraceRepository` | `data/traces/traces.json` |
| Single-turn datasets / examples | Postgres | `data/single-turn/*.json` |
| Single-turn eval runs / results | Postgres | `data/single-turn/*.json` |
| Multi-turn (conversation) eval | Postgres | `data/multi-turn/*.json` |
| Prompts | Postgres | `data/prompts/*.json` |
| Benchmark metadata | Postgres | `data/benchmark/*.json` |
| Interactions | Postgres `interactions` table | `data/traces/interactions.json` |
| Interaction evals | Postgres | `data/traces/interaction-evals.json` |
| LLM judge integrations | Postgres (preferred) | `data/llm-judge/*.json` |
| Observability metric results | Postgres (preferred) | `data/observability/metric-results.json` |
| Alert rules | Postgres (preferred) | `data/alerts/rules.json` |
| No-code pipelines / connectors | **Always JSON** | `data/pipelines/*.json` |
| Annotations | **Always JSON** | `data/annotations/*.json` |
| Per-trace inline evals | **Always JSON** | `data/traces/trace-evals/<id>.json` |
| Red team runs | **In-memory only** | Lost on restart |

`DATA_DIR` overrides the default `apps/ai-agent-eval/data/` path.

---

## Known gaps (upgrade drivers)

| Gap | Impact |
|---|---|
| **Dashboard reads unauthenticated** | `GET /dashboard/api/*` and most `GET /evaluation/*` expose traces, runs, and results to anyone who can reach port 4097. Server uses a single `DASHBOARD_API_KEY` env var — not per-request validation on reads. |
| **Write APIs mostly open** | Evaluation mutations, red-team runs, pipeline config, LLM judge credentials, and interaction ingest have no auth middleware. |
| **Judge worker sleep loop** | `judge-interactions.worker.ts` polls every `JUDGE_SLEEP_MS` (default 5s). No durable queue; Postgres `pg_notify` is best-effort wake-up only. |
| **No job queue** | Eval run execution, LLM judge metric runs, and pipeline runs are synchronous or fire-and-forget in-process — no retry/DLQ/backpressure. |
| **Single DB for everything** | Traces, eval datasets, interactions, judge state, and observability metrics share one Postgres instance (or one JSON tree). No retention tiering or read replicas. |
| **Red team runs ephemeral** | `RedTeamRunStore` is in-memory; dashboard history disappears on restart. |
| **No OTel native ingest** | Traces are custom JSON spans via SDK HTTP, not OpenTelemetry protocol. |
| **Mixed auth models** | Bearer (traces), optional headers (annotations), env-scoped key (dashboard), header on delete-only — no unified tenant auth. |

---

## Key source files

| File | Purpose |
|---|---|
| `apps/ai-agent-eval/src/server.ts` | Route mounting |
| `apps/ai-agent-eval/src/infrastructure/container.ts` | Repository selection, use-case wiring |
| `apps/ai-agent-eval/src/infrastructure/http/tracing.controller.ts` | Bearer auth middleware (traces only) |
| `apps/ai-agent-eval/src/infrastructure/http/dashboard.controller.ts` | Unauthenticated read API |
| `apps/ai-agent-eval/src/infrastructure/persistence/json-file-store.ts` | JSON collection layout |
| `apps/ai-agent-eval/src/workers/judge-interactions.worker.ts` | Polling judge worker |
| `packages/tracing-sdk/` | Agent SDK + eval/red-team clients |

---

## Phase 0 CI gate (`pnpm check`)

Root script: `pnpm typecheck && pnpm test && pnpm lint`

| Step | Status (2026-06-17) |
|---|---|
| `pnpm typecheck` | Green (backend + tooling) |
| `pnpm test` | Green (31 tests, `apps/ai-agent-eval`) |
| `pnpm lint` | **Red** — ~371 pre-existing ESLint errors in `apps/ai-agent-eval` (mostly `no-undef` for Node globals) |
| `pnpm check` | Fails until lint debt is cleared (tracked for a follow-up chore PR) |

---

## Related docs

- [ROADMAP.md](./ROADMAP.md) — Phases 1–4 upgrade plan
- [README.md](../../README.md) — Getting started
- [apps/ai-agent-eval/ARCHITECTURE.md](../../apps/ai-agent-eval/ARCHITECTURE.md) — Service deep-dive
