# Phase 3 — ClickHouse telemetry split

> Trace volume and dashboard analytics move to ClickHouse. Config stays in Postgres/JSON.

## Storage split

```mermaid
flowchart LR
  subgraph Writes
    SDK[SDK / OTLP ingest]
    API[Hono API]
  end

  subgraph Config["Postgres / JSON (config)"]
    PG[(Projects, API keys)]
    DS[(Datasets)]
    ER[(Eval run metadata)]
  end

  subgraph Telemetry["ClickHouse (telemetry)"]
    CH[(trace_summaries)]
    SP[(spans)]
    EV[(eval_results facts)]
  end

  SDK --> API
  API --> PG
  API --> CH
  API --> DS
  Worker[pnpm worker] --> CH
```

| Data | Store |
|------|-------|
| Trace summaries + spans | ClickHouse (`trace_summaries`, `spans`) |
| Eval result facts (analytics) | ClickHouse (`eval_results`) |
| Projects, API keys, datasets, eval run config | Postgres or JSON |
| Rubrics, pipelines, integrations | Postgres or JSON |

## Environment variables

| Variable | Purpose |
|----------|---------|
| `CLICKHOUSE_URL` | HTTP endpoint, e.g. `http://localhost:8124` (docker-compose host port) |
| `CLICKHOUSE_DATABASE` | Database name (default `qwery_eval`) |
| `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` | Docker dev defaults: `default` / `password` |
| `STORAGE_BACKEND` | `postgres` \| `clickhouse` \| `dual` |

When `CLICKHOUSE_URL` is unset, traces use Postgres/JSON only (local dev default).

## Feature flag behavior

| `STORAGE_BACKEND` | Writes | Reads |
|-------------------|--------|-------|
| `postgres` (default without CH) | Postgres/JSON | Postgres/JSON |
| `clickhouse` | ClickHouse | ClickHouse, fallback Postgres/JSON on miss |
| `dual` | **Both** Postgres/JSON + ClickHouse | ClickHouse when `projectId` set, else Postgres/JSON |

## ClickHouse schema

Tables in `apps/ai-agent-eval/src/infrastructure/clickhouse/schema.sql`:

- `trace_summaries` — one row per trace version (`ReplacingMergeTree`)
- `spans` — step-level payloads
- `eval_results` — scored eval rows for analytics

All tables:
- `ProjectId` first in `ORDER BY`
- Partitioned by `toYYYYMM(StartedAt)` or `CreatedAt`

## Query guardrails

- **Required:** `projectId` on ClickHouse trace list queries (throws `ClickHouseTenancyError` if missing)
- **Recommended:** `since` / `until` time range (defaults to last 90 days in dev with warning)

## Local development

```bash
docker compose up -d postgres clickhouse
```

Default host ports (avoid clashes with LangWatch on 5432/8123):

| Service | Host port |
|---------|-----------|
| Postgres | `5434` |
| ClickHouse HTTP | `8124` |

Add to `apps/ai-agent-eval/.env` (Bun loads this automatically — no shell `export` needed):

```env
DATABASE_URL=postgresql://postgres:password@localhost:5434/qwery_eval
CLICKHOUSE_URL=http://localhost:8124
CLICKHOUSE_DATABASE=qwery_eval
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=password
STORAGE_BACKEND=dual
```

**PowerShell** (session-only alternative to `.env`):

```powershell
$env:DATABASE_URL = "postgresql://postgres:password@localhost:5434/qwery_eval"
$env:CLICKHOUSE_URL = "http://localhost:8124"
$env:CLICKHOUSE_DATABASE = "qwery_eval"
$env:STORAGE_BACKEND = "dual"
```

```bash
pnpm migrate
pnpm migrate:clickhouse
pnpm dev:backend
pnpm worker
```

If port **4097** is already in use, stop the other qwery-eval instance or set `PORT=4098` in `.env`.

## Migration runbook

1. Start ClickHouse and run schema migration:
   ```bash
   pnpm migrate:clickhouse
   ```
2. Enable dual-write:
   ```bash
   STORAGE_BACKEND=dual
   ```
3. Backfill historical traces:
   ```bash
   pnpm migrate:traces-to-clickhouse
   ```
4. Verify dashboard lists traces for a project with lookback filter.
5. Cut over reads:
   ```bash
   STORAGE_BACKEND=clickhouse
   ```
6. Optionally stop writing span payloads to Postgres once confident (Postgres tables remain for rollback).

## Verification

```bash
pnpm typecheck
pnpm test

# After ingest
curl -H "Authorization: Bearer local-dev" \
  "http://localhost:4097/dashboard/api/traces?projectId=demo&lookback=7d"
```

## JSON fallback

Without `CLICKHOUSE_URL`, behavior is unchanged from Phase 2 — JSON file or Postgres trace storage only.
