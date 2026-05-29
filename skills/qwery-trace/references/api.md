# Trace API

Default backend:

```text
http://localhost:4097
```

Trace routes require:

```http
Authorization: Bearer <TRACING_API_KEY>
```

## Health

```http
GET /health
```

Expected:

```json
{
  "status": "ok",
  "service": "ai-agent-eval"
}
```

## List Traces

```http
GET /traces?projectId=<projectId>&conversationId=<conversationId>&status=completed&limit=10&offset=0
```

Supported filters:

- `projectId`
- `conversationId`
- `status`: `running`, `completed`, or `failed`
- `limit`
- `offset`

## Fetch Trace

```http
GET /traces/<traceId>
```

Check:

- `status`
- `error`
- `steps`
- `totalLatencyMs`
- `totalTokenUsage`
- `metadata`

## Debug Checklist

- Missing trace: backend URL, API key, project id, app never reached `startTrace`.
- No steps: wrappers are not on the executed path, or process exited before flush.
- Stuck `running`: missing `complete` or `fail`.
- Failed trace without step error: top-level handler failed before step instrumentation.
- Incorrect token usage: provider usage mapping is wrong.

