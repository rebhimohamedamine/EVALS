# qwery-eval

A self-contained LLM observability and evaluation system for AI agents.
Think of it as a lightweight local alternative to LangSmith or Braintrust.

## Packages

| Package | Description |
|---|---|
| `apps/ai-agent-eval` | Hono/Bun backend microservice — receives traces, stores data, runs evaluations |
| `apps/ai-agent-eval-ui` | Next.js 14 (App Router) frontend — dashboard, trace explorer, evaluation UI |
| `packages/tracing-sdk` | TypeScript SDK — import this into your agent to send traces to the backend |

## Architecture

```
Your Agent
  └─ @qwery/tracing-sdk ──► ai-agent-eval (port 4097) ──► Postgres (or JSON files)
                                                              ▲
                                                    ai-agent-eval-ui (port 3001)
```

The agent never talks to the backend directly. It uses `tracing-sdk`, which batches and flushes trace data in the background so tracing never blocks or breaks the agent.

## Prerequisites

- [Bun](https://bun.sh) ≥ 1.x
- Node.js ≥ 22.x
- pnpm ≥ 10.x
- PostgreSQL (optional — falls back to local JSON files without it)

## Getting Started

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment

Copy the example env file in the backend:

```bash
cp apps/ai-agent-eval/.env apps/ai-agent-eval/.env.local
```

Edit `.env.local`:

```env
PORT=4097

# Optional — remove to use JSON file storage instead
DATABASE_URL=postgresql://postgres:password@localhost:5432/qwery_eval

# Must match the TRACING_API_KEY used by agents sending traces
DASHBOARD_API_KEY=local-dev

# Optional — strict project binding per API key (JSON map)
# PROJECT_API_KEYS={"team-a-key":"project-a","team-b-key":"project-b"}

# Optional — admin key for future destructive operations
# ADMIN_API_KEY=replace-with-admin-secret

# Required before saving LLM provider API keys.
# Use a long random value or a base64-encoded 32-byte key.
QWERY_EVAL_CREDENTIALS_KEY=replace-with-a-secure-secret
```

### 3. Run the database migration (Postgres only)

```bash
pnpm migrate
```

### 4. Start the backend

```bash
pnpm dev:backend
```

The API is available at `http://localhost:4097`. Health check: `GET /health`.

### 5. Start the frontend

In a separate terminal:

```bash
pnpm dev:ui
```

Open `http://localhost:3001` in your browser.

### 6. Start the background worker

Eval runs, LLM judge metric runs, OTLP trace ingest, and online interaction judging are processed asynchronously:

```bash
pnpm worker
```

Dashboard and API routes under `/dashboard/api/*` and `/evaluation/*` require:

```http
Authorization: Bearer local-dev
```

See [docs/architecture-upgrade/01-phase1.md](docs/architecture-upgrade/01-phase1.md) for Phase 1 details.

### Phase 2 — OTLP, cost enrichment, SSE

- **OTLP ingest:** `POST /v1/traces` (OTLP/JSON) — also accepts `x-api-key` header
- **Cost enrichment:** dashboard traces include `cost.usd` from `src/config/llm-models.json`
- **Live UI:** `GET /dashboard/api/events?projectId=...&apiKey=...` (SSE)

See [docs/architecture-upgrade/02-phase2.md](docs/architecture-upgrade/02-phase2.md).

### Phase 3 — ClickHouse telemetry split

- **Traces/spans** → ClickHouse when `CLICKHOUSE_URL` is set
- **Config** (datasets, eval runs, keys) → Postgres/JSON unchanged
- **Feature flag:** `STORAGE_BACKEND=postgres|clickhouse|dual` (dual = write both, read CH)
- **Migrate:** `pnpm migrate:clickhouse` then `pnpm migrate:traces-to-clickhouse`

Local infra (Postgres **5434**, ClickHouse **8124** — avoids LangWatch on 5432/8123):

```bash
docker compose up -d postgres clickhouse
```

Set vars in `apps/ai-agent-eval/.env` (recommended on Windows):

```env
DATABASE_URL=postgresql://postgres:password@localhost:5434/qwery_eval
CLICKHOUSE_URL=http://localhost:8124
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=password
STORAGE_BACKEND=dual
```

PowerShell session vars: `$env:CLICKHOUSE_URL = "http://localhost:8124"` (not `export`).

See [docs/architecture-upgrade/03-phase3.md](docs/architecture-upgrade/03-phase3.md).

## Using the Tracing SDK

Install the SDK in your agent project:

```bash
pnpm add @qwery/tracing-sdk
```

Wire it up:

```typescript
import { TracingSdk } from '@qwery/tracing-sdk';

const sdk = new TracingSdk({
  baseUrl: 'http://localhost:4097',
  apiKey: 'local-dev',          // must match DASHBOARD_API_KEY
  failSilently: true,           // tracing errors never crash the agent
  flushIntervalMs: 2000,
  maxQueueSize: 50,
});

// Start a trace for each incoming request
const session = await sdk.startTrace({
  projectId: 'my-project',
  agentVersion: '1.0.0',
  modelName: 'gpt-4o',
  input: userQuery,
});

// Wrap LLM calls to capture token usage and latency
const llm = tracedLLM(yourLLMFunction, session, { name: 'gpt-4o' });

// Wrap tool calls
const search = tracedTool(yourSearchFn, session, { name: 'search_db' });

// Complete or fail the trace
await session.complete({ output: finalAnswer });
```

## Storage

| Mode | How to enable | Data location |
|---|---|---|
| JSON files | Omit `DATABASE_URL` | `apps/ai-agent-eval/data/` grouped by `traces/`, `single-turn/`, `multi-turn/`, and `benchmark/` |
| PostgreSQL | Set `DATABASE_URL` | Your Postgres database |

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check |
| `POST` | `/traces` | Create a new trace (requires Bearer auth) |
| `POST` | `/traces/:id/steps` | Add a step to a trace |
| `POST` | `/traces/:id/complete` | Mark a trace completed |
| `GET` | `/dashboard/overview` | Aggregated stats |
| `GET` | `/dashboard/traces` | List traces |
| `POST` | `/evaluation/datasets` | Create a dataset |
| `POST` | `/evaluation/runs` | Start an evaluation run |
| `GET` | `/evaluation/llm-judge/integrations?projectId=:id` | List project LLM judge integrations |
| `POST` | `/evaluation/llm-judge/metric-runs/estimate` | Estimate LLM judge calls and cost |
| `POST` | `/evaluation/llm-judge/metric-runs` | Start a confirmed background metric run |
| `GET` | `/evaluation/runs/:id/results` | Get evaluation results |
| `GET` | `/evaluation/red-team/scenarios` | List built-in red team scenarios |
| `POST` | `/evaluation/red-team/run-inline` | Score red team agent responses |
| `GET` | `/datasource/benchmark` | List importable benchmark datasources |
| `POST` | `/datasource/benchmark/bird` | Import BIRD questions into a benchmark eval dataset |
| `POST` | `/datasource/benchmark/beaver` | Import BEAVER text-to-SQL queries into a benchmark eval dataset |

## Scripts

| Command | Description |
|---|---|
| `pnpm dev:backend` | Start the backend in watch mode |
| `pnpm dev:ui` | Start the frontend dev server |
| `pnpm worker` | Start unified background worker (queue) |
| `pnpm migrate` | Apply the Postgres schema |
| `pnpm typecheck` | Type-check all packages |
| `pnpm test` | Run all tests |
| `pnpm lint` | Lint all packages |

## Benchmark datasource imports

Call `POST /datasource/benchmark/bird` to load BIRD rows into the backend as an
eval dataset. Each imported example stores the BIRD question as `input`, the
ground-truth SQL as `groundTruth`, and keeps evidence, complexity, HuggingFace
row data, and SQLite/database-description paths in `metadata`.

```json
{
  "datasetName": "benchmark-bird-formula-1",
  "task": "formula_1",
  "limit": 20,
  "datasourceRoot": "C:/path/to/MINIDEV"
}
```

### BEAVER

[BEAVER](https://beaverbench.github.io/) is an enterprise text-to-SQL benchmark (7,978 public queries across 812 tables / 19 domains, 4 datasets: `dw`, `dw_real`, `neutron`, `nova`). It is a **gated** Hugging Face dataset, so before importing you must authenticate on the host running the backend:

```bash
huggingface-cli login
# or export HF_TOKEN=hf_...
```

The backend shells out to a vendored Python downloader (`apps/ai-agent-eval/src/scripts/download-beaver.py`, requires `huggingface_hub`) to fetch `dev.json` / `dev_tables.json` per dataset, then creates a benchmark dataset with the question as `input`, the gold SQL as `groundTruth`, and the 5 subtask annotations (multi-table retrieval, join keys, column mapping, domain knowledge, subquery decomposition) plus `dataset`/`setting` in `metadata`. Each of the 3 hint settings (0 = no hints, 1 = schema-linking hints, 2 = all subtask hints) is imported as a separate `versionId` so you can compare hint-level performance.

```json
{
  "dataset": "dw",
  "setting": 0,
  "limit": 100
}
```

For execution-accuracy scoring, BEAVER ships MySQL dumps; convert them to DuckDB via:

```bash
pnpm eval:prepare:beaver-duckdb
```

(Requires MySQL dumps exported to `<data>/beaver/<dataset>/csv/` first.)
