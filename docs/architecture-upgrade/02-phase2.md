# Phase 2 — OTLP, cost enrichment, SSE

> Framework-agnostic ingest and real-time UI updates. Postgres/JSON storage unchanged.

## OTLP HTTP ingest

### Endpoint

| Method | Path | Auth |
|--------|------|------|
| `POST` | `/v1/traces` | `Authorization: Bearer $EVAL_API_KEY` **or** `x-api-key: $EVAL_API_KEY` |

Optional headers:

| Header | Purpose |
|--------|---------|
| `x-evals-project-id` (aliases `x-qwery-project-id`, `x-project-id`) | Fallback project; used only when no resource/span attribute below resolves (see order — note `service.name` wins over this header) |
| `Content-Type: application/json` | OTLP/JSON `ExportTraceServiceRequest` |

### Response

**202 Accepted**

```json
{ "jobId": "uuid", "status": "queued" }
```

Processing happens asynchronously via the `trace.ingest.otlp` queue job. Run `pnpm worker` to consume.

The job payload carries the caller's API key (`apiKey`) so the worker can scope the stored traces to it and check project access; monitor-eval and metric-recalculate jobs do the same. That means the secret is stored in the pg-boss job table (`pgboss.job.data`) until the job is archived. It is redacted (as `apiKeyId`, a SHA-256 hash) in worker logs and in `queue_failed_jobs`.

Protobuf (`application/x-protobuf`) is supported via `@opentelemetry/otlp-transformer`.

### Project resolution order

1. Resource attribute `evals.project_id` (alias `qwery.project_id`)
2. Resource attribute `project.id`
3. Root-span attribute `evals.project_id` (alias `qwery.project_id`) / `agent.id`
4. Resource attribute `service.name`
5. `x-evals-project-id` header (aliases `x-qwery-project-id`, `x-project-id`)
6. Fallback: `default`

Because `service.name` (step 4) beats the header, an exporter that sets `service.name` will land in a project named after the service unless it also sets `evals.project_id`. `setupEvalsOtel` / `setup_evals_otel` set `evals.project_id` when `projectId` is passed. The project must exist and be accessible to the API key, otherwise the ingest job is rejected.

### curl example

```bash
curl -X POST http://localhost:4097/v1/traces \
  -H "Authorization: Bearer $EVAL_API_KEY" \
  -H "Content-Type: application/json" \
  --data @apps/ai-agent-eval/src/infrastructure/otel/__fixtures__/sample-otlp-traces.json
```

### OpenTelemetry exporter (minimal)

Point any OTLP/HTTP JSON exporter at:

```
http://localhost:4097/v1/traces
```

Set headers:

```
Authorization=Bearer $EVAL_API_KEY
```

Add resource attribute `evals.project_id=demo` for project scoping (`qwery.project_id` is still accepted).

## Cost enrichment

Model pricing lives in `apps/ai-agent-eval/src/config/llm-models.json`.

After trace ingest (SDK `/traces` complete/fail **and** OTLP worker path):

- Token totals are aggregated on the trace
- Estimated `cost.usd` is computed from prompt/completion token counts
- Stored under `trace.metadata.enrichment.costUsd`
- Exposed in dashboard list items:

```json
{
  "tokens": { "total": 150, "prompt": 100, "completion": 50 },
  "cost": { "usd": 0.000125 }
}
```

## SSE real-time updates

### Endpoint

```
GET /dashboard/api/events?projectId=demo
```

Auth: Bearer, `x-api-key`, or `apiKey` query param (query param enables browser `EventSource`).

### Event types

| Event | When | Payload fields |
|-------|------|----------------|
| `trace.completed` | Trace completes or fails (SDK, OTLP) | `projectId`, `traceId`, `status`, `costUsd?` |
| `eval.run.completed` | Dataset eval run finishes | `projectId`, `runId`, `status` |
| `judge.metric.completed` | LLM judge metric run finishes | `projectId`, `runId`, `status` |
| `heartbeat` | Keep-alive (default 15s) | `{ at: ISO timestamp }` |
| `connected` | Stream opened | `{ projectId }` |

### Implementation

- In-process `EventEmitter` bus (`dashboard-event-bus.ts`)
- Single API instance only (Redis pub/sub deferred)
- UI hooks: observability trace list + test runs overview refetch on events

## Job queue addition

| Job name | Trigger | Handler |
|----------|---------|---------|
| `trace.ingest.otlp` | `POST /v1/traces` | Parse OTLP → save traces → enrich cost → publish SSE |

## Local development

```bash
# Terminal 1 — API
pnpm dev:backend

# Terminal 2 — worker (required for OTLP + eval jobs)
pnpm worker

# Terminal 3 — UI
pnpm dev:ui
```

## SDK compatibility

`@evals/tracing-sdk` public API is unchanged. Existing `/traces` REST flow still works; cost enrichment and SSE events are added on complete/fail.

## Verification

```bash
pnpm typecheck
pnpm test

# OTLP ingest
curl -X POST http://localhost:4097/v1/traces \
  -H "Authorization: Bearer $EVAL_API_KEY" \
  -H "Content-Type: application/json" \
  --data @apps/ai-agent-eval/src/infrastructure/otel/__fixtures__/sample-otlp-traces.json

# SSE (separate terminal)
curl -N "http://localhost:4097/dashboard/api/events?projectId=demo&apiKey=$EVAL_API_KEY"
```
