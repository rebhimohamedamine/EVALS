---
name: evals-instrumentation
description: Add Evals tracing to LLM, agent, RAG, tool-using, or workflow applications so runtime traces reach the evals backend. Use when the user asks to instrument an app, add tracing or observability, connect an application to evals, wrap LLM/tool/retriever calls, use the OpenAI/LangChain/LangGraph adapters, export OpenTelemetry/OTLP spans, verify trace ingestion, or retrofit Evals tracing into a TypeScript, Python, or other app.
---

# Evals Instrumentation

Add Evals tracing as an additive observability layer. Do not change business logic, prompts, model behavior, or user-facing outputs unless the user explicitly asks.

## Workflow

1. **Scope.** Identify the app, service, worker, CLI, or route to instrument. In monorepos, touch only the package or runtime path the user asked for. Find the start/test commands and package manager first.

2. **Inspect before editing.**
   - Read dependency manifests (`package.json`, `pyproject.toml`, `requirements.txt`, `go.mod`, ...).
   - Search for LLM calls, agent entrypoints, tool execution, retrieval, background jobs, existing telemetry.
   - Preserve any existing Evals, OpenTelemetry, LangSmith, Langfuse, Sentry or custom tracing.
   - Never read `.env` files or search the filesystem for secrets. If the key or URL is unclear, ask the user.

3. **Choose the integration path** (prefer the highest row that fits):

   | App uses | Path | Read |
   |---|---|---|
   | OpenAI SDK, LangChain or LangGraph (TS or Python), OpenAI Agents (Python) | First-party adapter | `references/typescript.md` / `references/python.md` |
   | Vercel AI SDK, Mastra, CrewAI, Haystack, LlamaIndex, or any OTel-instrumented stack | OTLP exporter | `references/otlp.md` |
   | Custom TypeScript/Node code | `@evals/tracing-sdk` wrappers | `references/typescript.md` |
   | Custom Python code | `evals.tracing` wrappers | `references/python.md` |
   | Any other language | REST API | `references/rest-api.md` |

4. **Instrument key boundaries.**
   - One trace per user request, job, CLI invocation or conversation turn. Multi-turn chat: reuse one `conversationId` across the turns' traces.
   - LLM calls → `llm_call`, tools/functions/DB/API calls → `tool_call`, retrieval/vector/search → `retrieval`, planning/parsing → `reasoning` or `custom`.
   - Add useful metadata (route, tenant, agent mode, prompt version). No secrets.

5. **Close traces reliably.** `complete({ output })` on success; `fail({ error })` on error, then rethrow. Flush before a short-lived process exits (`await sdk.flush()` / `sdk.flush()`). Tracing calls are queued, so without a flush the last steps and the completion can be lost.

6. **Verify with a real trace.** Follow `references/verification.md`: check health, run the smallest flow, then read the trace back **by id** and confirm status, steps and token totals. Do not claim success from "no error".

## Defaults

- Env vars (integrator auth, see `docs/integrator-auth.md`): `EVAL_API_KEY` (required, minted in Settings → API keys), `EVAL_PROJECT_ID` (project slug the key can access), `EVAL_BASE_URL` (optional).
- Base URL: `http://localhost:4097` talking to the backend directly; `http://localhost:3080` behind the Docker nginx.
- Required on every trace: `projectId`, `agentVersion`, `modelName`, `input`. Agent version: package version, git SHA, or `dev`.
- SDK defaults: `failSilently: true`, flush interval 2000 ms, queue 50, 3 retries.
- Never use the removed names `TRACING_API_KEY`, `QWERY_*`, `DASHBOARD_API_KEY`, `local-dev`.

## Implementation rules

- Keep tracing at the runtime boundary; wrap existing functions rather than changing signatures.
- Trace failures must not break the app unless the user asks for strict tracing. But while verifying, set `failSilently: false` (or `fail_silently=False`): silent mode hides rejected steps (e.g. a 400) and you will see a trace with missing steps.
- SDK payloads redact keys that look secret (`api_key`, `token`, `password`, ...) and truncate large text. Still avoid recording full prompts, user data or retrieved documents unless the app already records them and the user expects it.
- Do not fabricate verification. If no trace arrives, report the exact command, status code, or error.

## Common requests

- "Add Evals tracing to this app / trace my agent."
- "Wrap the LLM and tool calls so I can inspect them in the dashboard."
- "Trace my LangGraph/OpenAI app" → adapter.
- "Send my OpenTelemetry spans to evals" → OTLP.
- "Instrument this RAG pipeline and verify a trace appears."
