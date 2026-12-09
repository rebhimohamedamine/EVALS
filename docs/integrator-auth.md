# Integrator authentication

Human users sign in through the UI with email/password. The browser stores a session cookie (`qwery_session`); no API key is embedded in the frontend bundle.

Integrators (agents, eval suites, CI, tracing SDK) authenticate with **two environment variables**:

```env
EVAL_API_KEY=<minted from Settings → API keys>
EVAL_PROJECT_ID=<project slug, e.g. qwery-core>
EVAL_BASE_URL=http://localhost:4097   # optional
```

## Getting a key

1. Sign in to the evals UI.
2. Open **Settings → API keys** (or bootstrap the first admin — the UI shows the unrestricted `integratorApiKey` once with copyable `.env` / MCP snippets).
3. Mint an org- or project-scoped key (project create also mints one when the project has no key yet).
4. Copy the secret into `EVAL_API_KEY` in your app's environment.

The project slug you use in trace payloads and SDK calls must match the project the key can access. Set `EVAL_PROJECT_ID` to that slug.

## TypeScript SDK

```typescript
import { EvalClient, resolveEvalApiKey, resolveEvalProjectId } from "@evals/tracing-sdk/eval";

const client = new EvalClient(
  process.env.EVAL_BASE_URL ?? "http://localhost:4097",
  resolveEvalApiKey(),
);

const projectId = resolveEvalProjectId();
```

`resolveEvalApiKey()` and `resolveEvalProjectId()` read only `EVAL_API_KEY` and `EVAL_PROJECT_ID` — no legacy fallbacks.

## HTTP

Send the key on every request:

```
Authorization: Bearer <EVAL_API_KEY>
```

Alternative headers accepted by the server: `x-api-key`, or `apiKey` query param (avoid query params when possible).

## What is not integrator auth

| Variable | Purpose |
|----------|---------|
| `ADMIN_API_KEY` | Destructive/admin-only server operations (not integrator tracing) |
| `EVALS_SERVER_API_KEY` | Optional SSR server-to-server calls (not for browser or integrator clients) |
| LLM keys (`OLLAMA_API_KEY`, etc.) | Unrelated to evals auth |

## Legacy names removed

Do not use: `DASHBOARD_API_KEY`, `local-dev`, `TRACING_API_KEY`, `QWERY_TRACING_*`, `EVALS_API_KEY`, `NEXT_PUBLIC_DASHBOARD_API_KEY`, `PROJECT_API_KEYS`.
