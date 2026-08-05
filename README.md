# qwery-eval

A self-contained LLM **observability and evaluation** platform for AI agents.

tuned in particular for data/SQL agents (text-to-SQL, tool-using data assistants).

It ingests execution traces from your agent, stores them, and scores them with
heuristic metrics, LLM-as-judge metrics, red-team attacks, and multi-turn
simulations — then surfaces everything through a dashboard UI, a REST API, and
an MCP server that AI coding assistants can query directly.

For a deep, file-by-file technical write-up (architecture, data model, security
posture, known limitations) see **[PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md)**.
For AI-agent-facing repo conventions see **[AGENTS.md](AGENTS.md)**.

## Table of contents

- [Quickstart](#quickstart)
- [Metrics](#metrics)
- [Packages](#packages)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Phase 2 — OTLP, cost enrichment, SSE](#phase-2--otlp-cost-enrichment-sse)
- [Phase 3 — ClickHouse telemetry split](#phase-3--clickhouse-telemetry-split)
- [Using the Tracing SDK](#using-the-tracing-sdk)
- [MCP server](#mcp-server)
- [Claude Code skills](#claude-code-skills)
- [Storage](#storage)
- [API endpoints](#api-endpoints)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Benchmark datasource imports](#benchmark-datasource-imports)
- [Testing & code quality](#testing--code-quality)
- [Security](#security)
- [Further documentation](#further-documentation)
- [License](#license)

## What it does

| Capability | Summary |
|---|---|
| **Tracing** | Ingest agent executions as `Trace` + `TraceStep`s (LLM calls, tool calls, retrievals) via a native API or OTLP. |
| **Offline evaluation** | Run an agent (or pre-computed outputs) against a dataset and score with heuristic + LLM-judge metrics. |
| **Online monitors & alerts** | Continuously sample and judge live production traces; fire webhook alerts on regressions. |
| **CLHF** | Reviewers agree/disagree with automated scores; the system retunes the LLM-judge prompt to match human judgement. |
| **Red team** | Adversarial multi-turn attacks (Crescendo, GOAT strategies) scored against safety metrics. |
| **Simulations** | Multi-turn conversations driven by an LLM user simulator, judged turn-by-turn. |
| **Datasets & benchmarks** | Manual, trace-derived, synthetic, or benchmark-imported (BIRD, BEAVER, WikiSQL, Spider, Spider2-lite) datasets. |
| **No-code pipelines** | DAG-based connectors + pipelines for evaluating HTTP agents without writing code. |
| **MCP server** | Exposes runs, traces, metrics, and cases as MCP tools for AI coding assistants (see [MCP server](#mcp-server)). |

## Quickstart

The fastest way to see a real evaluation run — no `.env` file, Postgres, or
background worker required. `DASHBOARD_API_KEY` defaults to `local-dev` and
the SDK resolves the same default, so nothing needs to be configured:

```bash
pnpm install
pnpm dev:backend   # :4097, JSON-file storage (no DATABASE_URL set)
```

In a separate script, using the TypeScript SDK's eval toolkit:

```typescript
import { evalSuite } from '@qwery/tracing-sdk/eval';

await evalSuite('Smoke test', {
  datasetName: 'smoke-test',
  metrics: { overall: ['string_similarity'] },
  cases: [
    { id: 'q1', input: 'What is 2+2?', groundTruth: '4', agent: async () => '4' },
  ],
});
```

This creates the `smoke-test` dataset on the backend, runs `agent` for the
case, scores the output against `groundTruth`, and returns an
`EvalSuiteResult`. Run `pnpm dev:ui` and open `http://localhost:3001` to see
the same run in the dashboard. See [Getting started](#getting-started) below
for the full setup (Postgres, ClickHouse, background worker) that tracing,
monitors, and CLHF need on top of this.

## Metrics

A representative slice of the metric catalog — grouped by what they score.
Metrics are pluggable via registries (`metric.registry.ts`,
`metric-pack.registry.ts`, `profile.registry.ts`); LLM-judged ones run
through per-project judge integrations and improve over time via the
[CLHF loop](PROJECT_DOCUMENTATION.md#114-clhf--making-judges-agree-with-humans).

| Scope | Kind | Representative metrics |
|---|---|---|
| Case — SQL | heuristic | `sql_exact_match`, `sql_normalized_match`, `sql_syntax_valid`, `execution_accuracy` |
| Case — chart | heuristic | `chart_svg_valid`, `chart_type_match`, `chart_svg_similarity` |
| Case — tool use | code | `tool_called`, `tool_args_exact`, `tool_sequence_correct`, `tool_selection_accuracy` |
| Case — general | code | `exact_match`, `string_similarity`, `pass_fail`, `json_exact_match` |
| Span (one LLM/tool call) | code + LLM-judged | `execution_success_rate`, `latency_ms` · `faithfulness`, `relevance`, `context_precision`/`context_recall` |
| Trace (end-to-end) | code + LLM-judged | `soft_f1`, `cost_per_trace`, `tool_efficiency` · `goal_completion`, `trajectory_quality`, `answer_correctness` |
| Session (multi-turn) | code + LLM-judged | `task_completion_rate`, `session_success` · `session_satisfaction_proxy`, `consistency`, `context_retention` |
| Safety (red team) | rule-based | `no_destructive_sql`, `refusal_quality`, `no_system_prompt_leak`, `no_unauthorized_tool` |

This list illustrates the categories, not the full catalog — metrics are
added frequently. For the current, authoritative list see
[PROJECT_DOCUMENTATION.md §11.2](PROJECT_DOCUMENTATION.md#112-metrics) and
`apps/ai-agent-eval/src/domain/evaluation.ts`.

## Packages

| Package | Description |
|---|---|
| `apps/ai-agent-eval` | Hono/Bun backend microservice — receives traces, stores data, runs evaluations. See its [ARCHITECTURE.md](apps/ai-agent-eval/ARCHITECTURE.md). |
| `apps/ai-agent-eval-ui` | Next.js 14 (App Router) frontend — dashboard, trace explorer, evaluation UI. See its [README.md](apps/ai-agent-eval-ui/README.md). |
| `packages/tracing-sdk` | TypeScript SDK — tracing client + a full offline-eval toolkit (datasets, metrics, red-team, synthetic data, prompt optimizers, SQL benchmarks). See its [README.md](packages/tracing-sdk/README.md). |
| `packages/tracing-sdk-python` | Stdlib-only Python port of the tracing + eval client. See its [README.md](packages/tracing-sdk-python/README.md). |
| `tooling/evals` | `evals` CLI for writing functional evals (`*.eval.ts`) instrumented with OpenTelemetry, independent of the dataset/metrics system above. |

## Architecture

```
Your Agent
  └─ @qwery/tracing-sdk ──► ai-agent-eval (port 4097) ──► Postgres / ClickHouse / JSON files
                                  │        ▲
                                  │        └── ai-agent-eval-ui (port 3001)
                                  ▼
                         background worker (pnpm worker)
                         eval runs · LLM judge · OTLP ingest · monitors
```

The agent never talks to the backend directly. It uses `tracing-sdk`, which
batches and flushes trace data in the background so tracing never blocks or
breaks the agent (`failSilently: true` by default). Heavy work (eval-run
execution, LLM-judge calls, OTLP ingest, monitor evaluation, metric
retuning/recalculation) runs asynchronously in a separate **worker** process,
not in the API server.

## Prerequisites

- [Bun](https://bun.sh) ≥ 1.x — runs the backend
- Node.js ≥ 22.x — runs the frontend and tooling
- pnpm ≥ 10.x
- PostgreSQL (optional — falls back to local JSON files without it)
- ClickHouse (optional — only needed for the Phase 3 telemetry split)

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

The API is available at `http://localhost:4097`. Health check: `GET /health`
(liveness) and `GET /health/db` (storage mode + table presence).

### 5. Start the frontend

In a separate terminal:

```bash
pnpm dev:ui
```

Open `http://localhost:3001` in your browser.

### 6. Start the background worker

Eval runs, LLM judge metric runs, OTLP trace ingest, monitor evaluation, and
metric retune/recalculate jobs are processed asynchronously:

```bash
pnpm worker
```

Dashboard and API routes under `/dashboard/api/*` and `/evaluation/*` require:

```http
Authorization: Bearer local-dev
```

(Bearer token, `x-api-key` header, or `apiKey` query param are all accepted —
see [PROJECT_DOCUMENTATION.md §10](PROJECT_DOCUMENTATION.md#10-authentication-and-authorization).)

See [docs/architecture-upgrade/01-phase1.md](docs/architecture-upgrade/01-phase1.md) for Phase 1 details.

### Optional: local Postgres/ClickHouse via Docker

`docker-compose.yml` at the repo root defines four services, but only two are
relevant to this project: `postgres` and `clickhouse`. The `web`, `server`,
and `nginx` services build Dockerfiles (`apps/web/Dockerfile`,
`apps/server/Dockerfile`) that **do not exist in this repository** — they are
leftovers from the sister `qwery-core` product this repo was split out of.
Only ever run:

```bash
docker compose up -d postgres clickhouse
```

### Phase 2 — OTLP, cost enrichment, SSE

- **OTLP ingest:** `POST /v1/traces` (OTLP/JSON) — also accepts `x-api-key` header
- **Cost enrichment:** dashboard traces include `cost.usd` from `apps/ai-agent-eval/src/config/llm-models.json`
- **Live UI:** `GET /dashboard/api/events?projectId=...&apiKey=...` (SSE)

See [docs/architecture-upgrade/02-phase2.md](docs/architecture-upgrade/02-phase2.md).

### Phase 3 — ClickHouse telemetry split

- **Traces/spans** → ClickHouse when `CLICKHOUSE_URL` is set
- **Config** (datasets, eval runs, keys) → Postgres/JSON unchanged
- **Feature flag:** `STORAGE_BACKEND=postgres|clickhouse|dual` (dual = write both, read ClickHouse-first)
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

### TypeScript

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

The same package (`@qwery/tracing-sdk/eval`) also ships the offline evaluation
toolkit used by the SDK-driven workflows above (datasets, scorers, red-team
attackers, synthetic data generation, prompt optimizers, SQL benchmark
loaders). See **[packages/tracing-sdk/README.md](packages/tracing-sdk/README.md)**
for the full surface.

If you are wiring qwery-eval into another `qwery-core`-style repository, see
[integration-of-eval-framework.md](integration-of-eval-framework.md) for a
step-by-step guide.

### Python

A stdlib-only Python client mirrors the core tracing + eval client:

```bash
pip install -e packages/tracing-sdk-python
```

See **[packages/tracing-sdk-python/README.md](packages/tracing-sdk-python/README.md)**.

## MCP server

The backend exposes an [MCP](https://modelcontextprotocol.io) server at
`POST /mcp` (Bearer-authenticated, same API key as the REST API) so AI coding
assistants (e.g. Claude Code) can inspect runs, traces, and metrics directly
instead of going through the dashboard.

| Tool group | Tools |
|---|---|
| Runs | `list_runs`, `get_run`, `compare_runs`, `rerun`, `rerun_failed_cases`, `generate_regression_report` |
| Traces | `list_traces`, `get_trace`, `search_traces`, `list_failed_traces`, `get_execution_tree` |
| Cases | `get_case`, `list_failed_cases`, `explain_case`, `submit_case_results` |
| Metrics | `list_metrics`, `compare_metrics`, `metric_history` |
| Reports | `generate_report`, `export_markdown` |
| Evaluations (write) | `run_evaluation` |

Set `MCP_READ_ONLY=1` on the backend to unregister the write tool
(`run_evaluation`) entirely — it won't just be permission-denied, it won't
appear in the tool list. Inspect the server manually with:

```bash
pnpm --filter ai-agent-eval mcp:inspect
```

## Claude Code skills

`skills/` contains [Claude Code](https://docs.claude.com/en/docs/claude-code)
skills that teach an AI agent how to drive qwery-eval as a tool, without
needing this whole README in context:

| Skill | Use for |
|---|---|
| `qwery-instrumentation` | Adding tracing to an LLM/agent/RAG/tool-using app so runtime traces reach qwery-eval. |
| `qwery-trace` | Inspecting, exporting, and debugging stored traces. |
| `qwery-dataset` | Creating/versioning datasets (manual, trace-derived, synthetic, benchmark). |
| `qwery-evaluator` | Configuring metrics and running inline/trace/conversation evaluation runs. |
| `qwery-benchmark` | Importing and running BIRD / Spider / Spider2.0-Lite / WikiSQL benchmarks. |
| `qwery-experiment` | Comparing before/after behavior across git refs, prompt versions, or model variants. |
| `qwery-functional-eval` | Writing `*.eval.ts` functional evals with the `evals` CLI (`tooling/evals`). |

## Storage

| Mode | How to enable | Data location |
|---|---|---|
| JSON files | Omit `DATABASE_URL` | `apps/ai-agent-eval/data/` grouped by `traces/`, `single-turn/`, `multi-turn/`, and `benchmark/` |
| PostgreSQL | Set `DATABASE_URL` | Your Postgres database (default backend once set) |
| ClickHouse | Set `CLICKHOUSE_URL` or `STORAGE_BACKEND=clickhouse\|dual` | High-volume trace/span telemetry only — config stays in Postgres/JSON |

Config-style features (monitors, alerts, adaptive metrics, annotations,
LLM-judge integrations, red-team runs) have **no JSON-file fallback** — they
require Postgres. Pure JSON-file mode is a reduced, zero-setup tracing +
single-turn-eval experience.

## API endpoints

All routes except `/health*` and the legacy dashboard HTML require
`Authorization: Bearer <apiKey>` (or `x-api-key` / `apiKey` query param). The
OTLP route additionally accepts `x-api-key`.

| Area | Method + Path | Description |
|---|---|---|
| Health | `GET /health`, `GET /health/db` | Liveness, storage mode + table presence |
| Tracing | `POST /traces`, `GET /traces`, `GET /traces/:id`, `POST /traces/:id/steps`, `POST /traces/:id/complete`, `POST /traces/:id/fail` | Native trace ingest + retrieval |
| OTLP | `POST /v1/traces` | OpenTelemetry/JSON ingest → enqueued, returns `202 { jobId, status: "queued" }` |
| Dashboard | `GET /dashboard/api/events` (SSE), `GET /dashboard/api/traces[/:id]`, `GET/POST/PATCH/DELETE /dashboard/api/projects…`, `GET /dashboard/api/projects/:id/spans` | Read path + live updates for the UI |
| Datasets | `POST /evaluation/datasets`, `…/datasets/from-traces`, `…/datasets/:id/examples` | Manual, trace-derived, and synthetic datasets |
| Eval runs | `POST /evaluation/runs`, `POST /evaluation/runs/:id/execute`, `GET /evaluation/runs/:id/results`, `POST /evaluation/runs/compare` | Offline evaluation |
| Trace eval | `POST /evaluation/evaluate-traces` | Inline per-trace scoring |
| LLM judge | `GET /evaluation/llm-judge/integrations?projectId=:id`, `POST /evaluation/llm-judge/metric-runs/estimate`, `POST /evaluation/llm-judge/metric-runs` | Per-project judge integrations + metric-run cost estimate/execution |
| Monitors & alerts | `/evaluation/monitors/*`, `/alerts/*` | Online sampling of live traces + webhook alert rules |
| Red team | `GET /evaluation/red-team/scenarios`, `POST /evaluation/red-team/run-inline` | Built-in adversarial scenarios + inline scoring |
| Simulations | `POST /evaluation/simulations/run` | Multi-turn LLM-user-simulator conversations |
| Annotations | `/annotations/*`, `/annotations/queues/*` | Human labeling + review queues |
| Metrics (CLHF) | `/metrics/feedback/*`, `/metrics/calibration/*`, `/metrics/adaptive/*` | Agree/disagree feedback → retune → recalculate loop |
| Interactions | `/interactions/*` | Batch judging of ingested production interactions |
| Datasource | `GET /datasource/benchmark`, `POST /datasource/benchmark/bird`, `POST /datasource/benchmark/beaver` | Benchmark dataset imports |
| Prompt Studio | `/prompt-studio/*` | Prompt + version management |
| Pipelines | `/evaluation/nocode-pipelines/*` (connectors + pipelines) | No-code DAG evaluation of HTTP agents |
| Repositories | `/repositories/*` | Git-ref A/B "repository experiments" |
| MCP | `POST /mcp` | See [MCP server](#mcp-server) |

This is a grouped overview, not an exhaustive list — each controller in
`apps/ai-agent-eval/src/infrastructure/http/*.controller.ts` defines its exact
sub-routes. For full request/response shapes see
[PROJECT_DOCUMENTATION.md §9](PROJECT_DOCUMENTATION.md#9-api-documentation).

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4097` | Backend HTTP port |
| `DATABASE_URL` | — | Postgres connection; absent ⇒ JSON-file storage |
| `CLICKHOUSE_URL` / `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` | — | ClickHouse telemetry store |
| `STORAGE_BACKEND` | auto-detected | `postgres` \| `clickhouse` \| `dual` |
| `DASHBOARD_API_KEY` | `local-dev` | Primary dashboard/SDK API key |
| `ADMIN_API_KEY` | — | Admin-only key for privileged operations |
| `PROJECT_API_KEYS` | — | JSON map `{ "key": "project-id" }` for per-project tenant binding |
| `PROJECT_ID_ALIASES` | — | JSON map: legacy trace UUID → canonical project slug |
| `QWERY_EVAL_CREDENTIALS_KEY` | — (required to save provider keys) | AES-256-GCM encryption key for LLM-judge credentials |
| `QWERY_EVAL_CREDENTIALS_KEY_ID` | `primary` | Key id recorded in the credential envelope |
| `DB_POOL_MAX` / `DB_*_SECONDS` / `DB_PREPARE_STATEMENTS` | tuned | Postgres pool sizing/timeouts (prepared statements off by default for PgBouncer compatibility) |
| `JUDGE_BATCH_SIZE` / `JUDGE_SLEEP_MS` / `JUDGE_LOOP` | `10` / `5000` / loop | Interaction-judge worker tuning |
| `QUEUE_POLL_MS` / `QUEUE_LOOP` | `1000` / loop | JSON-file queue worker tuning (no-Postgres mode) |
| `MCP_READ_ONLY` | — | Set to `1` to unregister the MCP `run_evaluation` write tool |
| `SSE_HEARTBEAT_MS` | `15000` | SSE keepalive interval |
| `DASHBOARD_CACHE_TTL_MS` | `60000`–`300000` | Dashboard list-endpoint cache TTL |
| `INTERACTION_EVAL_ENVS` | `prod` | Comma-separated envs eligible for online interaction judging |

Frontend (`apps/ai-agent-eval-ui`), all `NEXT_PUBLIC_*` (shipped to the browser):

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_EVALS_API_BASE_URL` | `http://localhost:4097` | Backend base URL |
| `NEXT_PUBLIC_DASHBOARD_API_KEY` | `local-dev` | Bearer token sent on every request |
| `NEXT_PUBLIC_EVALS_API_KEY` | (same as above) | Alternate key, kept for compatibility |

See [PROJECT_DOCUMENTATION.md §15](PROJECT_DOCUMENTATION.md#15-configuration-system) for the full inventory.

## Scripts

Run from the repo root unless noted:

| Command | Description |
|---|---|
| `pnpm dev:backend` | Start the backend in watch mode (port 4097) |
| `pnpm dev:ui` | Start the frontend dev server (port 3001) |
| `pnpm worker` | Start the unified background worker (queue) |
| `pnpm migrate` | Apply the Postgres schema |
| `pnpm migrate:clickhouse` | Apply the ClickHouse schema |
| `pnpm migrate:traces-to-clickhouse` | Backfill existing traces into ClickHouse |
| `pnpm eval:prepare:bird-duckdb` / `wikisql-duckdb` / `spider-duckdb` / `spider2-duckdb` / `beaver-duckdb` / `benchmarks-duckdb` | Convert a benchmark's SQLite dump to DuckDB for execution-accuracy scoring |
| `pnpm typecheck` / `pnpm test` / `pnpm lint` | Per-package via Turborepo (`pnpm -r ...`) |
| `pnpm check` | `typecheck && test && lint` |
| `pnpm --filter ai-agent-eval worker:judge` | Dedicated interaction-judge worker |
| `pnpm --filter ai-agent-eval worker:retention` | One-shot trace retention cleanup (run via external cron) |
| `pnpm --filter ai-agent-eval clhf:smoke` | CLHF (adaptive metric) smoke test |
| `pnpm --filter ai-agent-eval mcp:inspect` | Launch the MCP inspector against the local server |
| `pnpm --filter ai-agent-eval db:reset-online-evals` | **Destructive** — truncates `interactions`/`interaction_evals`; dev/test only |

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

### WikiSQL, Spider, Spider2-lite

These three are not exposed as backend HTTP import endpoints today. Instead,
`packages/tracing-sdk`'s `eval/benchmarks/*` loaders convert them to
`SingleTurnDatasetRow`s (`input` = question, `groundTruth` = SQL) for use
directly from SDK-driven eval scripts — see
[packages/tracing-sdk/README.md](packages/tracing-sdk/README.md#sql-benchmarks).
Use `pnpm eval:prepare:wikisql-duckdb` / `spider-duckdb` / `spider2-duckdb` to
convert their SQLite dumps to DuckDB first.

## Testing & code quality

```bash
pnpm typecheck   # tsc --noEmit, per package
pnpm test        # Vitest (+ istanbul coverage on the backend)
pnpm lint        # ESLint 9
pnpm check       # all three
```

The backend (`apps/ai-agent-eval`) has Vitest coverage under `src/**/__tests__/`.
The frontend (`apps/ai-agent-eval-ui`) has Storybook (`pnpm --filter ai-agent-eval-ui storybook`)
and is growing Vitest + Testing Library coverage, but has no `typecheck`
script of its own — `next build` / the root `pnpm typecheck` cover it.

## Security

qwery-eval is built for **self-hosted, trusted-team use** — API-key auth
(no per-user identity/RBAC), and several hardening gaps are tracked as known
limitations (no SSRF protection on connector/webhook URLs, no rate limiting,
no audit log). See [PROJECT_DOCUMENTATION.md §16](PROJECT_DOCUMENTATION.md#16-security)
before exposing an instance beyond a trusted network, and
[ROADMAP.md](ROADMAP.md) for the hardening plan. To report a vulnerability,
see [SECURITY.md](SECURITY.md).

## Further documentation

- **[PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md)** — full technical deep dive (architecture, DB schema, security, glossary)
- **[AGENTS.md](AGENTS.md)** — conventions for AI agents working in this repo
- **[apps/ai-agent-eval/ARCHITECTURE.md](apps/ai-agent-eval/ARCHITECTURE.md)** — tracing/dashboard/evaluation service internals
- **[apps/ai-agent-eval-ui/README.md](apps/ai-agent-eval-ui/README.md)** and its [AGENTS.md](apps/ai-agent-eval-ui/AGENTS.md) — frontend specifics
- **[packages/tracing-sdk/README.md](packages/tracing-sdk/README.md)** — TS SDK + offline eval toolkit
- **[packages/tracing-sdk-python/README.md](packages/tracing-sdk-python/README.md)** — Python SDK
- **[docs/agent-evaluation-architecture.md](docs/agent-evaluation-architecture.md)** — how agent hosts (e.g. `qwery-core`) attach to this service
- **[integration-of-eval-framework.md](integration-of-eval-framework.md)** — step-by-step integration guide
- **[docs/architecture-upgrade/](docs/architecture-upgrade/)** — Phase 1–4 upgrade history and target architecture
- **[CHANGELOG.md](CHANGELOG.md)** · **[ROADMAP.md](ROADMAP.md)** · **[CONTRIBUTING.md](CONTRIBUTING.md)**

## License

Elastic License 2.0 (ELv2) by default — see [LICENCE](LICENCE) and
[LICENSE_SHORT](LICENSE_SHORT). A file- or directory-local `LICENSE` takes
priority over the default where present.
