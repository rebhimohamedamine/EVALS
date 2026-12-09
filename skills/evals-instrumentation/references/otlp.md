# OpenTelemetry / OTLP Ingest

Use for stacks that already emit OpenTelemetry: Vercel AI SDK (experimental telemetry), Mastra, CrewAI (via OpenLLMetry), Haystack, LlamaIndex (OpenInference), or any OTLP/HTTP exporter. Do not add first-party wrappers on top of these; that duplicates spans.

## Endpoint

```
POST {base}/v1/traces
Authorization: Bearer $EVAL_API_KEY        (or x-api-key)
Content-Type: application/json | application/x-protobuf
```

- Other content types get `415`; a malformed payload gets `422`.
- Success is `202 {"jobId": "...", "status": "queued"}`. Processing is **asynchronous** in the queue worker (job `trace.ingest.otlp`): a `202` does not mean the trace exists yet. The worker (`pnpm worker`, or the `worker` compose service) must be running, and traces appear a few seconds later.

## Project resolution (first match wins)

1. resource attribute `evals.project_id` (alias `qwery.project_id`)
2. resource attribute `project.id`
3. root-span attribute `evals.project_id` / `qwery.project_id` / `agent.id`
4. resource attribute `service.name`
5. header `x-evals-project-id` (aliases `x-qwery-project-id`, `x-project-id`)
6. `default`

Gotcha: `service.name` beats the header. Always set the resource attribute `evals.project_id=<slug>`; the project must be one the API key can access.

## Helpers

TypeScript (optional peer deps: `@opentelemetry/exporter-trace-otlp-http`, `sdk-trace-node`, `sdk-trace-base`, `resources`, `semantic-conventions`):

```ts
import { setupEvalsOtel } from "@evals/tracing-sdk/otel";
const otel = await setupEvalsOtel({
  baseUrl: process.env.EVAL_BASE_URL ?? "http://localhost:4097",
  apiKey: process.env.EVAL_API_KEY!,
  projectId: process.env.EVAL_PROJECT_ID,   // sets evals.project_id + header
  serviceName: "my-agent",
});
// on shutdown: await otel.shutdown();
```

`createEvalsOtlpExporterConfig({ baseUrl, apiKey, projectId })` returns `{ url, headers }` for any OTLP exporter (Vercel AI SDK, Mastra, ...).

Python (needs `opentelemetry-sdk`, `opentelemetry-exporter-otlp-proto-http`):

```python
from evals.tracing import setup_evals_otel
provider = setup_evals_otel(project_id=os.environ["EVAL_PROJECT_ID"], service_name="my-agent")
```

Reads `EVAL_BASE_URL` / `EVAL_API_KEY` / `EVAL_PROJECT_ID` when arguments are omitted; raises if no key.

## Verify

Post the repo fixture (targets project `demo`):

```bash
curl -X POST "$EVAL_BASE_URL/v1/traces" -H "Authorization: Bearer $EVAL_API_KEY" \
  -H "Content-Type: application/json" \
  --data @apps/ai-agent-eval/src/infrastructure/otel/__fixtures__/sample-otlp-traces.json
```

Expect `202`, then find the trace with `GET /traces?projectId=<slug>&limit=200` (the fixture has old timestamps, so it sorts below recent traces) and check `metadata.otlpTraceId`. If it never appears, the worker is not running or the job failed: check the worker logs and the `pgboss.job` table for the `trace.ingest.otlp` job state and error.

## Job payload security note

The queued OTLP job carries the caller's API key so the worker can scope and authorize the stored traces. It is redacted in worker logs and dead-letter rows but is present in `pgboss.job.data` until the job is archived.
