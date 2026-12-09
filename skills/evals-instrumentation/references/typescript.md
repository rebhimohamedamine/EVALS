# TypeScript / Node Integration

Package: `@evals/tracing-sdk` (workspace package `packages/tracing-sdk`, currently `private`). Outside the monorepo, use a workspace link, a local path dependency, or ask the user how they consume it.

Entry points:

| Import | Contents |
|---|---|
| `@evals/tracing-sdk` | `TracingSdk`, `TraceSession`, `tracedLLM`, `tracedTool`, `tracedRetriever`, `runWithSession`, `getCurrentSession` (also re-exports eval helpers) |
| `@evals/tracing-sdk/openai` | `wrapOpenAI` |
| `@evals/tracing-sdk/langchain` | `EvalsCallbackHandler` (LangChain **and** LangGraph) |
| `@evals/tracing-sdk/otel` | `setupEvalsOtel`, `createEvalsOtlpExporterConfig` (see `otlp.md`) |
| `@evals/tracing-sdk/eval` | eval suites/datasets (not tracing) |

## Minimal pattern (custom code)

```ts
import { TracingSdk, tracedLLM, tracedTool, tracedRetriever } from "@evals/tracing-sdk";

const tracing = new TracingSdk({
  baseUrl: process.env.EVAL_BASE_URL ?? "http://localhost:4097",
  apiKey: process.env.EVAL_API_KEY!,
  failSilently: true,
});

export async function runAgent(input: string) {
  const session = await tracing.startTrace({
    projectId: process.env.EVAL_PROJECT_ID!,
    agentVersion: process.env.AGENT_VERSION ?? "dev",
    modelName: process.env.AGENT_MODEL ?? "unknown", // required
    input,
    metadata: { runtime: "node" },
  });

  try {
    const search = tracedRetriever(vectorSearch, session, { name: "vector_db" });
    const lookup = tracedTool(queryDb, session, { name: "query_db" });
    const llm = tracedLLM(callModel, session, {
      name: "gpt-4o",
      extractOutput: (r) => r.text,
      extractTokenUsage: (r) =>
        r.usage
          ? {
              promptTokens: r.usage.prompt_tokens ?? 0,
              completionTokens: r.usage.completion_tokens ?? 0,
              totalTokens: r.usage.total_tokens ?? 0,
            }
          : null,
    });

    const docs = await search(input);
    const rows = await lookup({ input });
    const output = await llm({ input, docs, rows });

    session.complete({ output }); // queued, returns void
    return output;
  } catch (error) {
    session.fail({ error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    await tracing.flush(); // required before short-lived processes exit
  }
}
```

Wrapper notes:
- `tracedLLM(fn, session, opts)` wraps a **single-argument** async function `(input) => Promise<out>`; `tracedTool`/`tracedRetriever` wrap `(...args) => Promise<out>` and require `{ name }`.
- If the wrapped function throws, an error step is recorded and the error is rethrown.
- `session` may be `null`/omitted when the call runs inside `runWithSession` (below); otherwise the wrapper throws.

## Request-scoped context

Instead of passing `session` everywhere:

```ts
import { runWithSession } from "@evals/tracing-sdk";
await runWithSession(session, () => handleRequest());   // AsyncLocalStorage
```

Wrappers and adapters called inside resolve the session automatically.

## OpenAI adapter

```ts
import OpenAI from "openai";
import { wrapOpenAI } from "@evals/tracing-sdk/openai";

const openai = wrapOpenAI(new OpenAI(), { session }); // or omit session + runWithSession
await openai.chat.completions.create({ model: "gpt-4o-mini", messages });
```

Intercepts `chat.completions.create` and `responses.create`; streaming calls are recorded when the stream ends. Records `llm_call` steps with token usage. Requires the `openai` peer dependency.

## LangChain / LangGraph adapter

```ts
import { EvalsCallbackHandler } from "@evals/tracing-sdk/langchain";
const handler = new EvalsCallbackHandler({ session });
const out = await app.invoke(state, { callbacks: [handler] });
session.complete({ output: out });
await tracing.flush();
```

LLM and tool callbacks become `llm_call` / `tool_call` steps. Same handler for chains and LangGraph.

## Manual steps

For anything the wrappers do not fit: `session.addLlmStep`, `addToolStep`, `addRetrievalStep`, or `session.addStep({ type: "reasoning" | "custom", ... })`. Required fields: `name`, `input`, `output`, `latencyMs`, `startedAt`, `endedAt` (`Date`). `addToolStep` accepts `artifacts` (`table|chart|image|sql|text`). The SDK does not expose step `id`/`parentId` (nesting is REST/OTLP only).

## Token usage

```ts
{ promptTokens: number; completionTokens: number; totalTokens: number }
```

Omit or return `null` if the provider gives none. Trace totals are summed across steps.

## Where to place it

- Web server: inside the request handler. Agent service: around `run`/`invoke`/`chat`. CLI/script: around `main`, flush before exit. Queue worker: one trace per job. Multi-turn chat: stable `conversationId` on each `startTrace`.

## Behavior to know

- `startTrace` makes one blocking `POST /traces`; everything after is queued and sent by a background worker with retries (network/5xx only, never 4xx).
- With `failSilently: true`, an unreachable backend yields a no-op session and the app never sees an error — but rejected steps (4xx) are dropped silently too. Use `failSilently: false` while verifying.
- `sdk.shutdown()` drains the queue; `sdk.flush()` waits for pending calls.
