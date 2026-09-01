# Phase 1 — Production Foundations

> Auth, project scoping, job queue, retention. Completed as part of the architecture upgrade.
>
> **Superseded for integrator keys:** use `EVAL_API_KEY` — see [integrator-auth.md](../integrator-auth.md).

## Auth model

```mermaid
sequenceDiagram
    participant Client
    participant API as Hono API
    participant MW as bearerAuthMiddleware
    participant Store as Postgres / JSON

    Client->>API: Authorization: Bearer apiKey
    API->>MW: validate key
    alt invalid / missing
        MW-->>Client: 401
    else valid
        MW->>API: c.set apiKey
        API->>Store: scoped read/write
        Store-->>Client: 200 / 201
    end
```

### Environment variables

| Variable | Purpose |
|---|---|
| `DASHBOARD_API_KEY` | Default ingest + API key (fallback: `local-dev`) |
| `ADMIN_API_KEY` | Optional admin key (future destructive ops) |
| `PROJECT_API_KEYS` | Optional JSON map `{"api-key":"project-id"}` for strict project binding |

### Protected route prefixes

- `/dashboard/api/*` — dashboard read/write API (legacy HTML at `/dashboard/` stays public)
- `/traces/*`, `/evaluation/*`, `/interactions/*`, `/annotations/*`
- `/datasource/*`, `/prompt-studio/*`, `/repositories/*`, `/alerts/*`

Public: `GET /health`, `GET /health/db`, `GET /dashboard/` (legacy HTML).

## Project scoping

When `PROJECT_API_KEYS` is set, each API key may only access its mapped project.
Cross-project reads return **403 Forbidden**.

When unset (default local dev), any `projectId` is allowed under the single API key.

Implementation: `src/infrastructure/persistence/project-scope.ts`

## Job queue

| Job name | Trigger | Handler |
|---|---|---|
| `judge.interaction` | `POST /interactions/ingest-interactions` | Batch LLM judge for pending interactions |
| `eval.run.execute` | `POST /evaluation/runs/:id/execute` | Dataset eval run against live agent |
| `llm-judge.metric-run` | `POST /evaluation/llm-judge/metric-runs` | Background LLM metric scoring |

### Backends

| Mode | When | Storage |
|---|---|---|
| **pg-boss** | `DATABASE_URL` set | Postgres (`pgboss` schema) |
| **JSON file queue** | No `DATABASE_URL` | `data/queue/pending.json`, `data/queue/failed.json` |

Retries: 3 attempts with backoff. Failed jobs land in dead-letter store.

## Local development

```bash
# Terminal 1 — API
pnpm dev:backend

# Terminal 2 — unified worker (judge + eval + metric runs)
pnpm worker
```

## Retention

- Postgres: `eval_projects.retention_days` (default **90**)
- Worker: `pnpm --filter ai-agent-eval worker:retention` (manual / cron)
- JSON mode: `DEFAULT_RETENTION_DAYS` env (default 90)

## Breaking changes

1. **Dashboard API requires Bearer auth** — send `Authorization: Bearer $DASHBOARD_API_KEY`.
2. **`POST /evaluation/runs/:id/execute`** returns `{ jobId, status: "queued" }` with **202**.
3. **`POST /evaluation/llm-judge/metric-runs`** includes `jobId`; run `pnpm worker` to process.
