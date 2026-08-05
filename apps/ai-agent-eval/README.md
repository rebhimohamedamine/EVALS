# ai-agent-eval

Hono/Bun backend microservice for the **qwery-eval** platform — receives
traces (native + OTLP), stores them, runs offline/online evaluations, and
serves the dashboard's data API and the MCP server.

Part of the `qwery-eval` monorepo — see the root [`README.md`](../../README.md)
and [`AGENTS.md`](../../AGENTS.md) for the full platform architecture, and
this package's [`ARCHITECTURE.md`](./ARCHITECTURE.md) for how tracing,
dashboard, and evaluation actually work end to end.

## Stack

- **Bun** ≥ 1.x runtime + **Hono** ^4.10 (HTTP framework)
- **Zod** ^4 request/response validation (`@hono/zod-validator`)
- **postgres** (npm package) for Postgres, **ClickHouse** (HTTP) for telemetry, JSON files as a zero-config fallback
- **pg-boss** ^10 queue (Postgres-backed), with a JSON-file queue fallback
- **pino** ^9 logging (piped through `pino-pretty` in dev)
- **@modelcontextprotocol/sdk** — the `/mcp` server (see root README's [MCP section](../../README.md#mcp-server))
- **DuckDB** (`@duckdb/node-api`) for SQL benchmark execution-accuracy scoring
- **Vitest** ^4 + istanbul coverage

## Development

From the repository root:

```bash
pnpm dev:backend
# or
pnpm --filter ai-agent-eval dev
```

The API runs on **http://localhost:4097** (`PORT` env var). Health check:
`GET /health`; `GET /health/db` reports the resolved storage mode and table
presence.

```bash
pnpm --filter ai-agent-eval start          # bun run src/index.ts (no watch)
pnpm --filter ai-agent-eval typecheck
pnpm --filter ai-agent-eval test           # vitest run --coverage
pnpm --filter ai-agent-eval lint
```

### Workers

Async work (eval-run execution, LLM-judge calls, OTLP ingest, monitor
evaluation, metric retune/recalculate) runs in separate processes, not in the
API server:

```bash
pnpm --filter ai-agent-eval worker             # unified worker (all job types)
pnpm --filter ai-agent-eval worker:judge        # dedicated interaction-judge worker
pnpm --filter ai-agent-eval worker:retention    # one-shot trace retention cleanup (run via external cron)
```

### Migrations & data scripts

```bash
pnpm --filter ai-agent-eval db:migrate                     # Postgres schema
pnpm --filter ai-agent-eval db:migrate:clickhouse           # ClickHouse schema
pnpm --filter ai-agent-eval migrate:traces-to-clickhouse    # backfill traces into ClickHouse
pnpm --filter ai-agent-eval db:export-local                 # export Postgres → local JSON
pnpm --filter ai-agent-eval db:import-local                 # import local JSON → Postgres
pnpm --filter ai-agent-eval clhf:smoke                      # CLHF (adaptive metric) smoke test
pnpm --filter ai-agent-eval mcp:inspect                     # launch MCP inspector against this server
```

`pnpm --filter ai-agent-eval db:reset-online-evals` is **destructive** — it
truncates `interactions`/`interaction_evals`. Dev/test only, never production.

## Environment

Copy `.env` to `.env.local` and adjust (`.env` itself is git-ignored — see
`.gitignore` — so it's safe to keep local secrets there). The full variable
reference lives in the root [README §Environment variables](../../README.md#environment-variables)
and [PROJECT_DOCUMENTATION.md §15](../../PROJECT_DOCUMENTATION.md#15-configuration-system);
the essentials to get running locally:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `4097`) |
| `DATABASE_URL` | Postgres connection; omit for JSON-file storage |
| `CLICKHOUSE_URL` / `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` | ClickHouse telemetry store (optional) |
| `STORAGE_BACKEND` | `postgres` \| `clickhouse` \| `dual` |
| `DASHBOARD_API_KEY` | Primary API key (default `local-dev`) |
| `QWERY_EVAL_CREDENTIALS_KEY` | Required before saving any LLM-judge provider credentials (AES-256-GCM) |

LLM-judge provider credentials can instead be supplied per-environment
(`JUDGE_API_URL`/`JUDGE_API_KEY`, or `AZURE_API_KEY`/`AZURE_RESOURCE_NAME`/
`AZURE_OPENAI_DEPLOYMENT`/`AZURE_API_VERSION`, or Ollama's `OLLAMA_BASE_URL`/
`OLLAMA_API_KEY`) for the simpler env-configured judge client used by inline
evaluation — see [docs/agent-evaluation-architecture.md §5.3](../../docs/agent-evaluation-architecture.md#53-llm-as-judge-online-evals-env--smoke-tests).

## Source layout

```
src/
├── domain/               Trace, Evaluation, Monitor, RedTeam, AdaptiveMetric — pure logic + ports
├── domain/registries/     Metric / metric-pack / profile / extractor registries
├── application/           ~50 use-cases, metric-router, safety-metrics, CLHF services
├── rubrics/                LLM-judge rubrics + prompt builder
├── infrastructure/http/   Hono controllers + auth middleware
├── infrastructure/persistence/   Postgres + JSON-file repositories, schema.sql, migrations
├── infrastructure/clickhouse/    ClickHouse client, schema, dual-write repository
├── infrastructure/queue/  pg-boss + JSON queue, job handlers
├── infrastructure/otel/    OTLP parsing + ingest
├── infrastructure/mcp/     MCP server + tool registrations
├── workers/                Worker entrypoints (queue, judge-interactions, retention)
└── config/                 Static config (llm-models.json pricing)
```

Everything above is wired together once, in
`src/infrastructure/container.ts` — the single dependency-injection point
that selects Postgres vs. JSON repositories from env at startup. See
[PROJECT_DOCUMENTATION.md §6](../../PROJECT_DOCUMENTATION.md#6-backend-architecture)
for the full hexagonal-architecture write-up and
["Add a new feature" / "Create a worker" / "Add a metric" walkthroughs](../../PROJECT_DOCUMENTATION.md#23-developer-guide).

## Tests

Tests live under `src/**/__tests__/*.test.ts` and run with Vitest + istanbul
coverage (`pnpm test`, or `pnpm --filter ai-agent-eval test`).
