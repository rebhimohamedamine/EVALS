---
name: qwery-trace
description: Inspect, export, summarize, debug, and troubleshoot traces stored in qwery-eval. Use when the user asks to view recent traces, fetch a trace by id, diagnose missing or failed trace steps, compare trace behavior, export trace evidence, or understand runtime behavior captured by Qwery tracing.
---

# Qwery Trace

Use this skill to work with traces already ingested by qwery-eval. Prefer read-only inspection unless the user explicitly asks to modify annotations or derived datasets.

## Workflow

1. Establish context.
   - Identify backend URL, project id, trace id, conversation id, status filter, or time window.
   - Use `http://localhost:4097` as the default backend.
   - Use `TRACING_API_KEY` or the documented local fallback `local-dev` when the user confirms local development.

2. Check backend health.
   - Read `references/api.md`.
   - Call `GET /health` before assuming trace ingestion is broken.

3. List or fetch traces.
   - Use `GET /traces?projectId=...&limit=...` for recent traces.
   - Use `GET /traces/:id` for a specific trace.
   - Keep list queries small. Prefer `limit=10` unless the user asks for bulk export.

4. Analyze trace quality.
   - Confirm status, total latency, token usage, and error fields.
   - Inspect step order, step type, latency, token usage, metadata, and artifacts.
   - Identify missing boundaries: LLM calls, tools, retrieval, reasoning, completion, or failure.

5. Report findings clearly.
   - Include trace id, project id, status, top latency contributors, errors, and likely instrumentation gaps.
   - Do not expose secrets or raw sensitive payloads. Summarize or redact when needed.

## Common Tasks

- "Show recent traces for this project."
- "Why did this trace fail?"
- "Export this trace as evidence for an eval."
- "Find traces stuck in running status."
- "Compare two traces and tell me what changed."

