---
name: qwery-instrumentation
description: Add Qwery tracing to LLM, agent, RAG, tool-using, or workflow applications so runtime traces can be sent to qwery-eval. Use when the user asks to instrument an app, add tracing or observability, connect an application to qwery-eval, wrap LLM/tool/retriever calls, verify trace ingestion, or retrofit Qwery tracing into a TypeScript/Node app or another app via the REST API.
---

# Qwery Instrumentation

Use this skill to add Qwery tracing as an additive observability layer. Do not change business logic, prompts, model behavior, or user-facing outputs unless the user explicitly asks.

## Workflow

1. Determine scope.
   - Identify the app, service, worker, CLI, or route to instrument.
   - In monorepos, instrument only the package or runtime path the user asked for.
   - Find start/test commands and the package manager before editing.

2. Inspect before editing.
   - Check dependency manifests: `package.json`, `pnpm-workspace.yaml`, `pyproject.toml`, `requirements.txt`, `go.mod`, or similar.
   - Search source for LLM calls, agent entrypoints, tool execution, retrieval, background jobs, and existing telemetry.
   - Look for existing Qwery, OpenTelemetry, LangSmith, Arize, Braintrust, Langfuse, Sentry, or custom trace code and preserve it.
   - Never read `.env` files or search the filesystem for secrets. If keys or URLs are unclear, ask the user or use documented defaults.

3. Choose integration path.
   - For TypeScript/Node apps, prefer `@qwery/tracing-sdk`; read `references/typescript.md`.
   - For other languages or minimal integrations, use Qwery's HTTP API; read `references/rest-api.md`.
   - For verification and troubleshooting, read `references/verification.md`.

4. Instrument key boundaries.
   - Create one trace per user request, job, CLI invocation, or conversation turn.
   - Record LLM calls as `llm_call` steps.
   - Record tools/functions/database actions as `tool_call` steps.
   - Record retrieval/vector/search operations as `retrieval` steps.
   - Add useful metadata such as route, tenant, datasource, agent mode, model, prompt version, or feature flag. Do not include secrets or raw credentials.

5. Complete or fail traces reliably.
   - Mark successful execution with `session.complete({ output, metadata })`.
   - Mark errors with `session.fail({ error, metadata })`, then rethrow or preserve the original error behavior.
   - Flush or shut down the SDK before short-lived processes exit.

6. Verify ingestion.
   - Confirm the qwery-eval backend is reachable with `GET /health`.
   - Run the smallest local flow that produces one trace.
   - Fetch traces with `GET /traces?projectId=...&limit=...` or inspect the UI.
   - If verification fails, distinguish app-side instrumentation failure from backend/auth/storage failure.

## Defaults

Use these defaults unless the repo or user specifies otherwise:

- Backend URL: `http://localhost:4097`
- API key env var: `TRACING_API_KEY`
- Local development fallback API key: `local-dev`
- Project ID: app/package/service name
- Agent version: package version, git SHA, deployment version, or `dev`
- SDK fail behavior: `failSilently: true` for production-like code
- Flush interval: `2000` ms

## Implementation Rules

- Keep tracing code close to the runtime boundary. Avoid large rewrites.
- Prefer wrapping existing functions over changing their signatures. If a signature must change, keep the change narrow and update all call sites.
- Do not let trace failures break the app unless the user asks for strict tracing.
- Avoid logging full prompts, user data, or retrieved documents unless the app already records them and the user expects it.
- Preserve existing tracing or monitoring systems; Qwery can run alongside them.
- Do not fabricate verification. If no trace arrives, report the exact command, response, or error.

## Common User Requests

- "Add Qwery tracing to this app."
- "Trace my agent with qwery-eval."
- "Wrap the LLM and tool calls so I can inspect them in the dashboard."
- "Make this service send traces to localhost:4097."
- "Instrument this RAG pipeline and verify a trace appears."

