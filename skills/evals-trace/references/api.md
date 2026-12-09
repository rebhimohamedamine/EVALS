# Trace read APIs

Base: `http://localhost:4097` (backend) or `http://localhost:3080` (Docker nginx). Auth on every call: `Authorization: Bearer $EVAL_API_KEY` (also `x-api-key`).

## Health

```
GET /health      → {"status":"ok","service":"ai-agent-eval"}
GET /health/db
```

## 1. Native API (integrator, key-scoped)

Traces are owned by the API key that wrote them. Another key gets `403`/`404` for them, and lists only contain your key's traces.

```
GET /traces?projectId=&conversationId=&status=&limit=&offset=
GET /traces/:id
```

- `status`: `running | completed | failed`. `limit` 1–200 (higher → `400`). Unknown params such as `since` are **silently ignored** here (use the dashboard API or MCP for time windows). Newest first.
- `projectId` must be one the key can access (`403` otherwise). Omitting it lists all of your key's traces.
- Responses are full trace objects: `id, projectId, conversationId, agentVersion, modelName, origin, input, output, status, error, totalLatencyMs, totalTokenUsage{promptTokens,completionTokens,totalTokens}, metadata, startedAt, endedAt, steps[]` **plus `apiKey` (your real secret — strip it)**.
- Step: `id, traceId, sequence, parentId, type, name, input, output, error, latencyMs, tokenUsage, metadata, artifacts[], startedAt, endedAt`.
- `conversationId` defaults to the project id when the app did not set one, so filtering on it only separates traces when the app sets real conversation ids.
- **List steps are a summary** (placeholder `custom` steps named `step` may appear, step counts can differ). Use `GET /traces/:id` for the real step list.
- `metadata` can carry `spanCount`, `toolCalls`, `origin`, `otlpTraceId` (OTLP-ingested), and `enrichment` (cost).
- `404 {"error":"Trace not found: <id>"}` for unknown ids.

Note: on a backend built before the ClickHouse list-query fix, `status=running` can return traces whose latest version is already `completed`/`failed` (rows not yet merged). Verify individual traces with `GET /traces/:id`.

## 2. Dashboard API (project-scoped, what the UI uses)

Accepts a Bearer key or a session; access is by **project role**, not by key ownership, so it also shows traces written by other keys in the project.

```
GET /dashboard/api/traces?projectId=&lookback=<n>m|<n>h|<n>d|all&limit=50&offset=0
GET /dashboard/api/traces/:traceId
GET /dashboard/api/projects/:projectId/spans?limit=
GET /dashboard/api/events?projectId=&apiKey=...      # SSE: trace.completed, eval.run.completed, ...
```

- List → `{ traces: [{ traceId, conversationId, startTime, inputValue, outputValue, model, spanCount, durationMs, status: "ok"|"error", tokens{total,prompt,completion}, cost{usd}, toolCalls[] }] }`. `status` here is `error` when the trace failed **or any step has an error**. Default lookback is 14 days; `lookback=all` returns everything. An unrecognized `lookback` value silently falls back to 14 days. `limit` caps at 10 000. Responses are cached briefly.
- Detail → `{ traceId, spanCount, rootOperation, spans[] }` with a synthetic root span `agent.run` and one span per step (`llm.call`, `tool.<name>`, `retrieval.<name>`, else the step name). Spans carry `spanId, parentSpanId, durationMs, status, attributes, events`.
- No `apiKey` field is returned.

## 3. MCP (`POST /mcp`, streamable HTTP)

JSON-RPC over HTTP. Send `Accept: application/json, text/event-stream`; responses are SSE (`data: {...}`).

```
initialize  → response header `mcp-session-id`
notifications/initialized
tools/call {"name": "...", "arguments": {...}}     (send mcp-session-id on each call)
```

Trace tools:

| Tool | Arguments | Returns |
|---|---|---|
| `list_traces` | `projectId, conversationId, status, since(ISO), limit` | summaries: `id, projectId, conversationId, agentVersion, modelName, status, error, stepCount, totalLatencyMs, startedAt, endedAt` |
| `list_failed_traces` | `projectId, since, limit` | same, status=failed |
| `get_trace` | `traceId` | full trace with flat steps incl. `parentId` |
| `get_execution_tree` | `traceId` | nested tree with per-node self-latency (find slowest/failing step) |
| `search_traces` | `query, projectId, status, since, limit(≤100), scanLimit(≤1000)` | case-insensitive substring match over input/output/metadata; returns `scannedCount`, `matchedCount`, `traces` |

Other MCP tools cover runs, cases, metrics, reports and evaluations (see those skills). MCP `get_trace` output also includes the trace's real `apiKey` (verified); strip it like the native API. `get_execution_tree` and the list/search tools do not include it.

## 4. Per-trace evaluation

```
GET /evaluation/traces/:traceId/eval  → {"result": null} | {"result": {...saved inline eval...}}
```

## Analysis recipes

- **Slowest step:** sort `steps` by `latencyMs` (or MCP `get_execution_tree` for self-latency in nested traces).
- **Token sanity:** `totalTokenUsage.totalTokens` should equal the sum over `llm_call` steps' `tokenUsage`.
- **Stuck trace:** `status == "running"` on `GET /traces/:id` with a `startedAt` well in the past.
- **Compare two traces:** diff step sequences (`type:name`), per-step latency, token totals, and `error`/`status`; call out added/removed/reordered steps.
- **Failed without step error:** failure came from the top-level handler; look at trace `error` and the last step before it.
