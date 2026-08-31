# Integration of the Eval Framework into qwery-core

This document explains how to integrate `evals` into any project that follows the qwery-core architecture — specifically a Hono/Bun server using `@qwery/agent-factory-sdk` for the AI agent.

The public repo at https://github.com/Guepard-Corp/qwery-core ships without any tracing. This guide covers everything needed to add it from scratch.

---

## Architecture Overview

```
qwery-core (your agent)
├── packages/tracing-sdk        ← SDK that sends trace data
└── apps/server
    ├── src/lib/tracing.ts      ← SDK singleton
    └── src/routes/chat.ts      ← starts a trace per request

         │  HTTP POST /traces (fire-and-forget)
         ▼

evals (this repo)
├── apps/ai-agent-eval          ← receives, stores, scores traces  (port 4097)
└── apps/ai-agent-eval-ui       ← dashboard + evaluation UI        (port 3001)
```

The two repos are fully decoupled. If the eval backend is down, the agent continues working — the SDK is configured `failSilently: true`.

---

## Step 0 — Get the tracing-sdk into qwery-core

The SDK lives in `evals/packages/tracing-sdk`. You have two options:

### Option A — Copy for local development

```bash
cp -r ../evals/packages/tracing-sdk packages/tracing-sdk
```

It is automatically picked up by the existing workspace glob `packages/**` in `pnpm-workspace.yaml` — no workspace config change needed.

### Option B — Publish to npm (CI / production)

In `evals`, set `"private": false` in `packages/tracing-sdk/package.json`, then:

```bash
cd packages/tracing-sdk
npm publish --access public
```

Then reference it by version instead of workspace in Step 1.

---

## Step 1 — Add the dependency

In `apps/server/package.json`, add to `dependencies`:

```json
"@evals/tracing-sdk": "workspace:*"
```

Or if published to npm:

```json
"@evals/tracing-sdk": "^0.1.0"
```

Then install:

```bash
pnpm install
```

---

## Step 2 — Create the SDK singleton

Create `apps/server/src/lib/tracing.ts`:

```typescript
import { TracingSdk } from '@evals/tracing-sdk';

let sdk: TracingSdk | undefined;

/**
 * Returns the TracingSdk singleton.
 * If TRACING_BASE_URL or TRACING_API_KEY are not set, returns null
 * — the app continues unaffected (fail silently by design).
 */
export function getTracingSdk(): TracingSdk | null {
  const baseUrl = process.env['TRACING_BASE_URL'];
  const apiKey = process.env['TRACING_API_KEY'];

  if (!baseUrl || !apiKey) return null;

  sdk ??= new TracingSdk({
    baseUrl,
    apiKey,
    failSilently: true,
    maxQueueSize: 50,
    flushIntervalMs: 2000,
    maxRetries: 3,
    retryBaseDelayMs: 200,
  });

  return sdk;
}

/** Gracefully drain the flush queue. Call on process shutdown. */
export async function shutdownTracing(): Promise<void> {
  await sdk?.shutdown();
}
```

---

## Step 3 — Wire tracing into the chat route

In `apps/server/src/routes/chat.ts`, add the import at the top:

```typescript
import { getTracingSdk } from '../lib/tracing';
```

Then inside the request handler, after `getTelemetry()` and before `prompt()`:

```typescript
// ── Tracing (non-blocking, fail-silent) ──────────────────────────────────
const tracing = getTracingSdk();

const lastUserMessage = messages.findLast(
  (m) => normalizeUIRole(m.role) === 'user',
);
const extractText = (msg: unknown): string => {
  if (!msg) return '';
  if (typeof msg === 'string') return msg;
  const m = msg as Record<string, unknown>;
  if (typeof m['content'] === 'string') return m['content'];
  if (Array.isArray(m['parts'])) {
    return (m['parts'] as Array<Record<string, unknown>>)
      .filter((p) => p['type'] === 'text')
      .map((p) => p['text'])
      .join(' ');
  }
  return JSON.stringify(msg);
};

const traceSession = tracing
  ? await tracing.startTrace({
      projectId: slug,
      agentVersion: '1',
      modelName: model,
      input: extractText(lastUserMessage),
      metadata: { trigger: body.trigger },
    })
  : undefined;
```

Pass `traceSession` into `prompt()`:

```typescript
const response = await prompt({
  conversationSlug: slug,
  messages: validatedMessages,
  model,
  datasources,
  repositories,
  telemetry,
  traceSession,           // ← activates all internal tracing automatically
  generateTitle: true,
  mcpServerUrl,
}).catch((err: unknown) => {
  traceSession?.fail({ error: err instanceof Error ? err.message : String(err) });
  void tracing?.flush();
  throw err;
});

await tracing?.flush();
return response;
```

### Why no extra wrapping is needed

The `prompt()` function (via `agent-session.ts` and `registry.ts` in `@qwery/agent-factory-sdk`) already instruments itself when a `traceSession` is present. It automatically records:

| What | Recorded at |
|---|---|
| Datasource loading | `agent-session.ts` |
| Tool registry build | `agent-session.ts` |
| Prompt build | `agent-session.ts` |
| Every tool call + result + latency | `registry.ts` |
| LLM calls + token usage | `agent-session.ts` |

The `TraceSession` returned by `tracing.startTrace()` satisfies the `TraceSessionLike` interface defined in `packages/agent-factory-sdk/src/agents/tracing.ts`, so it slots in directly with no adapter needed.

---

## Step 4 — Add env vars

In `apps/server/.env`:

```env
TRACING_BASE_URL=http://localhost:4097
TRACING_API_KEY=<your-platform-api-key>
TRACING_PROJECT_ID=qwery-core
```

Get the API key from the evals dashboard: **Project → Integrations → API keys** (mint an org- or project-scoped key). Use that exact secret as `TRACING_API_KEY` / `QWERY_TRACING_API_KEY`. The `projectId` in every trace payload must match the project the key belongs to (e.g. `qwery-core`).

Legacy local dev only: `TRACING_API_KEY=local-dev` works when the evals backend has `DASHBOARD_API_KEY=local-dev` and no DB-backed keys are in use. Production and org-scoped keys are the supported path.

If these are absent, `getTracingSdk()` returns `null` and tracing is completely skipped — zero performance impact on any request.

---

## Step 5 — (Optional) Graceful shutdown

In `apps/server/src/index.ts`, drain the flush queue before the process exits:

```typescript
import { shutdownTracing } from './lib/tracing';

process.on('SIGTERM', async () => {
  await shutdownTracing();
  process.exit(0);
});
```

---

## Step 6 — Start everything

```bash
# Terminal 1 — eval backend
cd evals
pnpm install
pnpm dev:backend    # http://localhost:4097

# Terminal 2 — eval UI
pnpm dev:ui         # http://localhost:3001

# Terminal 3 — qwery-core server (with env vars set)
cd qwery-core
pnpm server:dev     # http://localhost:4096
```

Open `http://localhost:3001`. Every chat request to the server now appears as a trace session in the UI with a full step-by-step breakdown.

---

## Summary of files changed in qwery-core

| File | Change |
|---|---|
| `packages/tracing-sdk/` | Copy from `evals/packages/tracing-sdk` |
| `apps/server/package.json` | Add `"@evals/tracing-sdk": "workspace:*"` |
| `apps/server/src/lib/tracing.ts` | Create — SDK singleton |
| `apps/server/src/routes/chat.ts` | Add import + `traceSession` wiring |
| `apps/server/.env` | Add `TRACING_BASE_URL` + `TRACING_API_KEY` |
