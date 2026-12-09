# AI Agent Eval — Service Documentation

## Table of Contents

1. [Tracing](#1-tracing)
2. [Dashboard](#2-dashboard)
3. [Evaluation](#3-evaluation)
4. [Frontend](#4-frontend)

---

## 1. Tracing

### What it does

Tracing captures everything that happens during a single agent turn: which LLM calls were made, which tools ran, what was retrieved, how long each step took, and what artifacts (SQL, charts, tables) were produced. This data is what the Dashboard visualizes and what the Evaluation service scores.

---

### How tracing actually works

There is a dedicated SDK — `packages/tracing-sdk` (TypeScript) or `packages/tracing-sdk-python` (Python) — that the agent imports. The agent never talks to the Tracing HTTP service directly. Instead it uses the SDK, which handles batching, retries, and fire-and-forget delivery in the background so that tracing never slows down or breaks the agent. Two other ingest paths exist: OTLP (`POST /v1/traces`, for OpenTelemetry-instrumented stacks) and the first-party OpenAI / LangChain adapters (see `docs/framework-adapters.md`).

#### Step 1 — Configure the SDK

The agent creates one `TracingSdk` instance at startup, pointing at the tracing backend:

```typescript
import { TracingSdk } from '@evals/tracing-sdk';

const sdk = new TracingSdk({
  baseUrl: 'http://localhost:4097',
  apiKey: process.env.EVAL_API_KEY!,   // minted in Settings → API keys
  failSilently: true,   // tracing errors never crash the agent
  flushIntervalMs: 2000,
  maxQueueSize: 50,
});
```

Behind the scenes this starts a `FlushWorker` — a background interval that drains a queue of pending HTTP calls every 2 seconds (or immediately when the queue fills to 50 items).

#### Step 2 — Start a trace for each request

When a user query arrives, the agent opens a new trace:

```typescript
const session = await sdk.startTrace({
  projectId: 'my-project',
  agentVersion: '1.4.2',
  modelName: 'gpt-4o',
  input: userQuery,
});
```

This makes a single blocking HTTP call (`POST /traces`) to create the trace record and get back a `traceId`. Everything after this is non-blocking.

#### Step 3 — Record steps automatically (wrappers)

Instead of manually timing and logging each call, the SDK provides wrapper functions that instrument existing functions transparently:

**`tracedLLM`** — wraps any LLM callable:
```typescript
const llm = tracedLLM(openaiClient.chat, session, {
  name: 'gpt-4o',
  extractTokenUsage: (res) => ({
    promptTokens: res.usage.prompt_tokens,
    completionTokens: res.usage.completion_tokens,
    totalTokens: res.usage.total_tokens,
  }),
});

// Now just call it normally — timing and token tracking happen automatically
const response = await llm(messages);
```

**`tracedTool`** — wraps any tool function:
```typescript
const searchDb = tracedTool(originalSearchDb, session, { name: 'search_db' });

// Calling searchDb records a tool_call step with input, output, and latency
const rows = await searchDb(query);
```

**`tracedRetriever`** — same pattern for retrieval steps.

Each wrapper uses a `timed()` utility that records `startedAt`, `endedAt`, and `latencyMs` automatically. If the wrapped function throws, the error is captured in the step and re-thrown so the agent's own error handling is unaffected.

#### Step 4 — Steps are enqueued, not sent immediately

When a wrapper records a step, it calls `session.addStep(payload)`, which puts the HTTP call onto the `FlushWorker`'s queue. The agent continues executing without waiting for the step to be sent. The worker drains the queue in the background, retrying up to 3 times with exponential backoff on network errors.

#### Step 5 — Close the trace

When the agent produces its final answer:

```typescript
session.complete({ output: finalAnswer });
// or on error:
session.fail({ error: errorMessage });
```

These are also enqueued (non-blocking). Before process exit, call `sdk.flush()` or `sdk.shutdown()` to ensure nothing is lost.

#### `failSilently` mode

With `failSilently: true` (the default), if the tracing backend is down or unreachable:
- `startTrace` catches the error and returns a **no-op session** — every method on it does nothing.
- Enqueued operations that fail after all retries are silently discarded.

The agent never sees a tracing error. Tracing is strictly observability infrastructure and must never impact production requests.

---

### Data model

A **Trace** represents one complete agent turn:

| Field | Description |
|---|---|
| `id` | Trace ID assigned by the backend |
| `projectId` | Project slug supplied by the caller; the API key must have access to it (else `403`) |
| `conversationId` | Optional; groups the traces of a multi-turn chat |
| `agentVersion` | e.g. `"1.4.2"` (required) |
| `modelName` | e.g. `"gpt-4o"` (required) |
| `origin` | Optional: `application` \| `evaluation` \| `simulation` \| `playground` |
| `status` | `running` → `completed` or `failed` (terminal states are immutable) |
| `input` / `output` | The user query and final agent answer |
| `startedAt` / `endedAt` | Wall clock times |
| `totalLatencyMs` / `totalTokenUsage` | Aggregated across steps |
| `metadata` | Free-form JSON |
| `steps[]` | Ordered list of Steps |

Each **Step** has a `type` (`llm_call`, `tool_call`, `retrieval`, `reasoning`, `custom`), `name`, `input`/`output`, `error`, `latencyMs`, `startedAt`/`endedAt`, optional `tokenUsage`, `metadata`, an optional caller-supplied `id` and `parentId` (for nesting; REST/OTLP only — the TS SDK's `AddStepPayload` does not expose them), and an optional list of **Artifacts**. Artifacts are typed payloads — `sql`, `chart`, `table`, `image`, `text` — with their raw content encoded as UTF-8 or base64.

---

### The backend endpoints

All endpoints require `Authorization: Bearer $EVAL_API_KEY` (or `x-api-key`; mint in Settings → API keys):

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/traces` | Create a new trace (called by SDK `startTrace`) |
| `POST` | `/traces/:id/steps` | Append a step (called by the flush worker) |
| `POST` | `/traces/:id/complete` | Mark completed |
| `POST` | `/traces/:id/fail` | Mark failed |
| `GET` | `/traces` | List traces; query: `projectId`, `conversationId`, `status`, `limit` (1–200), `offset` |
| `GET` | `/traces/:id` | Fetch a single trace |
| `POST` | `/v1/traces` | OTLP ingest (JSON or protobuf); returns `202` and is processed by the queue worker — see `docs/architecture-upgrade/02-phase2.md` |
| `POST` | `/interactions/ingest-interactions` | Production interaction events (`{events:[…]}`) for online judging |

The body of each request is validated with Zod (failures return `400`). Steps cannot be added to a trace that is already completed or failed, and a trace cannot be completed/failed twice — the domain rejects these with `422`.

---

## 2. Dashboard

The Dashboard service is the read path for the frontend UI. It exposes two endpoints: one to list traces and one to fetch a single trace's full span detail. It does no writes.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/dashboard/api/traces` | List traces with optional `lookback` and `limit` query params |
| `GET` | `/dashboard/api/traces/:id` | Fetch full span detail for a single trace |

These endpoints require a session cookie (browser UI) or `Bearer` token (integrator clients). See [docs/integrator-auth.md](../../docs/integrator-auth.md).

### What the controller does

The controller reads raw `Trace` objects from the same repository used by the Tracing service and maps them into two response shapes:

- **List response** — one lightweight row per trace containing: `traceId`, `conversationId`, `model`, `spanCount`, `durationMs`, `status`, `tokens`, and a list of distinct tool call names. This feeds the traces table in the UI.
- **Detail response** — the full trace expanded into a flat list of spans with timing, attributes, and artifacts. The spans are sorted by start time so the UI can render a timeline.

The `lookback` query param (e.g. `6h`, `24h`) is parsed into a cutoff timestamp and passed to the repository as a filter.

---

## 3. Evaluation

The Evaluation service lets you measure how well the agent's outputs match expected (golden) outputs. It supports two workflows.

### Inline per-trace evaluation

You pick a trace that was already recorded, provide the expected output for each category (SQL, chart, tools, or plain text), and the service scores the agent's actual output against it. Results are saved per-trace and shown in the UI the next time you open that trace.

**Endpoint:** `POST /evaluation/evaluate-traces`

The service finds the actual artifact from the trace (looking for SQL in step artifacts first, then sniffing step output; same approach for SVG charts). It then runs the appropriate metric functions and writes the result to `data/trace-evals/<traceId>.json`. The next time the panel opens, `GET /evaluation/traces/:id/eval` reads that file back.

### Dataset-driven evaluation

You build a dataset of input/golden-output pairs, then trigger a run which replays every example against a live agent and scores the results.

**Dataset endpoints:**

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/evaluation/datasets` | Create a new dataset |
| `POST` | `/evaluation/datasets/:id/examples` | Upload examples to a dataset |
| `GET` | `/evaluation/datasets` | List all datasets |
| `GET` | `/evaluation/datasets/:id` | Get a dataset with its examples |
| `POST` | `/evaluation/datasets/from-traces` | Create a dataset from existing traces |

**Run endpoints:**

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/evaluation/runs` | Create a new evaluation run |
| `POST` | `/evaluation/runs/:id/execute` | Execute the run (calls the live agent for each example) |
| `GET` | `/evaluation/runs/:id` | Get a run's status |
| `GET` | `/evaluation/runs` | List all runs |
| `GET` | `/evaluation/runs/:id/results` | Get scored results for a completed run |

When a run executes, it sends each example's input to the configured `agentUrl` via HTTP, collects the response, and scores it against the golden output using the same metric functions as the inline flow.

### Metrics

The metric catalog is large and evolves frequently. The authoritative definitions live in `src/domain/evaluation.ts` (and are surfaced through the registries in `src/domain/registries/`). Metrics are organised by scope (`case`, `span`, `trace`, `session`) and by category — SQL, chart, tool, general, span-level (heuristic + LLM-judged), trace-level, and session-level.

For the full, current list see `src/domain/evaluation.ts` and `src/domain/registries/metric.registry.ts`. The examples below illustrate the historic SQL / chart / overall families and may not reflect every metric now available.

#### SQL (`computeSqlMetrics`) — illustrative

| Metric | What it checks |
|---|---|
| `sql_exact_match` | Exact match after lowercasing and whitespace normalization |
| `sql_normalized_match` | Same as above but also strips comments and trailing semicolons |
| `sql_syntax_valid` | Parses successfully under a supported SQL dialect |
| `column_mapping_f1` | Parser-derived F1 over referenced columns |

#### Chart (`computeChartMetrics`) — illustrative

| Metric | What it checks |
|---|---|
| `chart_svg_valid` | Output contains a well-formed `<svg>` tag |
| `chart_type_match` | SVG contains the expected chart type keyword (bar, line, pie, etc.) |
| `chart_svg_similarity` | Levenshtein similarity between the two SVG strings |
| `chart_data_present` | SVG contains colored, non-zero-size data elements (filters out invisible/background rects) |

#### Overall (`computeOverallMetrics`) — illustrative

| Metric | What it checks |
|---|---|
| `exact_match` | Exact string equality after trimming |
| `string_similarity` | Levenshtein similarity normalized to 0–1 |
| `contains_match` | Golden text appears somewhere in the agent output |
| `pass_fail` | Output is non-empty and not an error message |
| `json_exact_match` | Deep equality of parsed JSON |

---

## 4. Frontend

The frontend (`apps/ai-agent-eval-ui`) is a **Next.js 14 (App Router) + React 18.3 + TypeScript** dashboard running on dev port **3001** (`next dev -p 3001`). It is part of the `evals` monorepo — the backend API lives in this package (`apps/ai-agent-eval`, port 4097).

### Routing & rendering

Routes are file-based under `app/`. All dashboard routes live under `app/dashboard/**` (e.g. `app/dashboard/projects/[id]/observability/[streamId]/page.tsx`, `app/dashboard/datasets/`, `app/dashboard/metrics/`, `app/dashboard/projects/[id]/red-team/`). Pages are hybrid Server / Client Components: server components fetch initial data and pass it to `"use client"` interactive components.

### Backend communication

- **Base URL:** `NEXT_PUBLIC_EVALS_API_BASE_URL` (default `http://localhost:4097`).
- **Auth:** every `fetch` uses `withAuthHeaders()` + session cookies (`credentials: "include"`). Integrator clients use `EVAL_API_KEY` — see [docs/integrator-auth.md](../../docs/integrator-auth.md).
- **Live updates:** `EventSource` on `/dashboard/api/events?projectId=...&apiKey=...` (SSE) — consumers refetch on `trace.completed` / `eval.run.completed`.
- **Streaming runs:** `runEvalPipelineStream` reads a fetch `ReadableStream` line-by-line (NDJSON) for pipeline executions.
- API clients live in `lib/api/*` (one module per backend domain).

### State management

No global state library (no Redux/Zustand/Jotai). State is component-local `useState`/`useReducer`, plus a single `ProgressJobsProvider` React Context for async-operation progress tracking. `localStorage` persists the active project id (`evals-active-project-id`); `sessionStorage` persists progress jobs.

### Styling

Tailwind CSS 3.4 with shadcn-style UI primitives (Radix UI + class-variance-authority). Tables use `@tanstack/react-table` ^8; icons use `lucide-react`.

### Test coverage

The UI package currently has **no tests**. The backend (`apps/ai-agent-eval`) has vitest coverage under `src/**/__tests__/`.

### Persistence

When `DATABASE_URL` is set, all data goes to Postgres. Otherwise the service writes JSON files under `data/` — one file per trace, dataset, and evaluation run. This means the service works with zero setup locally.

Per-trace inline eval results are stored separately in `data/trace-evals/` rather than in the main evaluation tables, since they don't belong to a dataset or run.
