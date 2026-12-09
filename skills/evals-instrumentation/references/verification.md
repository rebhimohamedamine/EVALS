# Verification

Verify with the smallest flow that produces one trace, then read it back by id. "No error" is not verification: with `failSilently` (the default) a rejected step disappears silently.

## 1. Backend health

```
GET {base}/health        → {"status":"ok","service":"ai-agent-eval"}
GET {base}/health/db
```

If it fails, start the backend from the evals repo (`pnpm dev:backend`, port 4097) or the Docker stack (nginx on 3080). `/health` and `POST /traces` only route correctly through nginx on 3080 after the stack is rebuilt with the current `nginx/nginx.conf`; until then use `http://localhost:4097`.

## 2. Reference smoke test (SDK-independent of the user's app)

Proves auth, the project, and the SDK → backend path work before touching the user's code:

```bash
EVAL_API_KEY=... EVAL_PROJECT_ID=... EVAL_BASE_URL=http://localhost:4097 \
  python skills/evals-instrumentation/scripts/smoke_trace.py
```

Expect `SMOKE OK`. It writes two small traces tagged `smoke-<timestamp>` into the project. Ask the user for the key/project (never read `.env`); tell them the smoke traces will appear in their project.

## 3. Verify the user's instrumentation

Run the smallest flow that hits the instrumented boundary, with `failSilently: false` / `fail_silently=False` for this run, then:

```
GET {base}/traces?projectId=<slug>&limit=5              # find the trace id (newest first)
GET {base}/traces/<id>                                  # authoritative detail
```

Check, on `GET /traces/<id>`:

- `projectId`, `agentVersion`, `modelName`, `input` are as expected.
- `status` is `completed` or `failed`, not `running`.
- `steps` has an entry for each LLM / tool / retrieval boundary, in order, with the right `type`.
- Errors show on the failing step (`error`) and the app's own error behavior is unchanged.
- LLM steps have `tokenUsage`, and `totalTokenUsage.totalTokens` is the sum.

Note: the **list** view is a summary; it can show placeholder `custom` steps named `step` and shorter step lists. Always judge steps from `GET /traces/:id`.

For adapters (OpenAI, LangChain/LangGraph), expect `llm_call` / `tool_call` steps named after the model/tool. For OTLP, see `otlp.md` (a `202` only means queued).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `401` | Missing/invalid key. Mint one in Settings → API keys and set `EVAL_API_KEY`. Legacy names (`TRACING_API_KEY`, `QWERY_*`, `local-dev`) no longer work. |
| `403` | Key cannot access `projectId`. Set `EVAL_PROJECT_ID` to a project slug the key is scoped to. |
| `400` on create/step | Body failed validation (missing `modelName`, non-numeric `tokenUsage`, bad step `type`, ...). The response body names the field. With `failSilently` this shows up only as *missing steps*. |
| Trace exists but a step (often the last LLM step) is missing | A step was rejected (see `400`) or the process exited before `flush()`. Re-run with `failSilently: false` and flush. |
| Trace stays `running` | `complete`/`fail` not called on some path, or not flushed before exit. |
| `422` | Writing to a trace that is already `completed`/`failed`. |
| `301` on `POST /traces` via port 3080 | Old nginx config. Rebuild the stack, or target `:4097`. |
| No trace at all | Wrong base URL/key/project, wrapper not on the executed path, or the backend was down (silent mode returns a no-op session). |
| OTLP `202` but no trace | Worker not running, or the ingest job failed. See `otlp.md`. |
| App behavior changed | Revert the behavioral change; keep only tracing. |
