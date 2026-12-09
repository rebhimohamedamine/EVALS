---
name: evals-trace
description: Inspect, export, summarize, debug, and troubleshoot traces stored in evals. Use when the user asks to view recent traces, fetch a trace by id, find failed or stuck traces, search traces, see a trace's execution tree or slowest step, diagnose missing or wrong trace steps, compare two traces, export trace evidence, or understand runtime behavior captured by Evals tracing.
---

# Evals Trace

Read and analyze traces already ingested by evals. Read-only unless the user explicitly asks to change something. To *create* traces or fix instrumentation, use `evals-instrumentation`.

## Pick the read surface

| Need | Use | Scope |
|---|---|---|
| Quick summary, redacted export, stuck/failed lists | `scripts/inspect_trace.py` (wraps native `/traces`) | Traces written with **the same** `EVAL_API_KEY` |
| Failed traces, search text, slowest step, parent/child tree | MCP tools at `POST /mcp` (`list_failed_traces`, `search_traces`, `get_execution_tree`, `get_trace`, `list_traces`) | Same key as native |
| What the UI shows: cost, tool-call names, span timings, all project traces | Dashboard API `GET /dashboard/api/traces`, `/dashboard/api/traces/:id` | Any project the caller can view |
| Per-trace evaluation result | `GET /evaluation/traces/:id/eval` | Returns `{"result": null}` if never evaluated |

Details, parameters and gotchas: `references/api.md`.

## Workflow

1. **Context.** Backend URL (`http://localhost:4097` direct; `:3080` behind Docker nginx), project slug, trace/conversation id, status, or window. Needs `EVAL_API_KEY` (Settings → API keys). Never read `.env` files; ask the user for the key.
2. **Health.** `GET /health` before assuming ingestion is broken.
3. **List small, then fetch.** `python skills/evals-trace/scripts/inspect_trace.py --status failed --limit 10`, then `--id <traceId>` for one trace. Use `--json` for a redacted export.
4. **Judge steps from the detail, not the list.** The list view is a summary and can show placeholder `custom` steps named `step`.
5. **Analyze** each trace: status; total latency and the slowest step; token totals vs `llm_call` steps; each step's `type`, `error`, `parentId`; missing boundaries (LLM, tool, retrieval, completion/failure).
6. **Report:** trace id, project, status, top latency contributors, errors, likely instrumentation gaps. Summarize sensitive payloads instead of pasting them.

## Security: strip `apiKey`

The native API (`GET /traces`, `GET /traces/:id`) echoes the caller's **real API secret** in an `apiKey` field on every trace. Never print, quote, save or export that field. `inspect_trace.py` removes it; if you fetch with curl/code, drop it first. Also redact anything secret-like in `input`/`output`/`metadata`.

## Debug checklist

- **No trace at all:** wrong base URL/key/project; the app never reached `startTrace`; backend was down (silent SDK mode returns a no-op session); trace written by a *different* API key (native API returns 404/403 for other keys' traces; use the dashboard API).
- **Trace but missing steps (esp. the last LLM step):** a step was rejected (400) while the SDK ran in silent mode, or the process exited before `flush()`. See `evals-instrumentation` verification.
- **Stuck `running`:** `complete`/`fail` missing on some path, or not flushed. Confirm with `--id`; do not trust `status=running` lists on a backend built before the status-filter fix (they can include traces that already finished).
- **Failed trace without a failing step:** the error happened outside instrumented calls (top-level handler).
- **Tokens 0 but `llm_call` steps exist:** provider usage not mapped (`extractTokenUsage` / `extract_token_usage`).
- **OTLP trace missing:** `202` only means queued; check the worker (see `evals-instrumentation/references/otlp.md`).
- **Nested spans flat:** SDK steps have no `parentId`; nesting comes from OTLP or REST `parentId`.

## Common requests

- "Show recent traces for this project."
- "Why did this trace fail?" / "What's broken right now?"
- "Find traces stuck in running."
- "Find the trace where the agent queried table X."
- "What's the slowest step in this trace?"
- "Export this trace as evidence for an eval" (redacted).
- "Compare two traces and tell me what changed."
