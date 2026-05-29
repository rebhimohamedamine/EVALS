# Verification

Verify with the smallest flow that produces one trace.

## Backend Health

Check:

```http
GET http://localhost:4097/health
```

Expected shape:

```json
{
  "status": "ok",
  "service": "ai-agent-eval"
}
```

If this fails, start the backend from the `qwery-eval` repo with `pnpm dev:backend` or use the backend URL provided by the user.

## Trace Ingestion

After running the instrumented app, fetch recent traces:

```http
GET http://localhost:4097/traces?projectId=<projectId>&limit=10
Authorization: Bearer <TRACING_API_KEY>
```

Then fetch the specific trace:

```http
GET http://localhost:4097/traces/<traceId>
Authorization: Bearer <TRACING_API_KEY>
```

Check:

- Trace has expected `projectId`, `agentVersion`, `modelName`, and `input`.
- Trace status is `completed` or `failed`, not permanently `running`.
- Steps are present for LLM/tool/retrieval boundaries.
- Errors are recorded on failed steps without swallowing app errors.
- Token usage and latency appear when the app/provider exposes them.

## Troubleshooting

- `401`: API key mismatch. Use the same value as backend `DASHBOARD_API_KEY` or user-provided tracing key.
- `404` for trace: wrong backend URL, project, API key, or the trace never flushed.
- No steps: wrapper is not on the executed code path, or short-lived process exits before `flush`.
- Trace stays `running`: missing `complete` or `fail` in success/error paths.
- App behavior changed: revert the behavioral change and keep only tracing.

