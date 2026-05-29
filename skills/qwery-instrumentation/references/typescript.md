# TypeScript / Node Integration

Use `@qwery/tracing-sdk` when the target app is TypeScript or JavaScript.

## Install Or Link

In the `qwery-eval` monorepo, the SDK package is `packages/tracing-sdk` and exports:

- `TracingSdk`
- `TraceSession`
- `tracedLLM`
- `tracedTool`
- `tracedRetriever`
- `EvalClient` and eval helpers

For external apps, add `@qwery/tracing-sdk` using the repo's package manager. If the package is not published in the environment, use a workspace link, local package reference, or ask the user how they want to consume the SDK.

## Minimal Pattern

```ts
import { TracingSdk, tracedLLM, tracedTool } from "@qwery/tracing-sdk";

const tracing = new TracingSdk({
  baseUrl: process.env.QWERY_EVAL_URL ?? "http://localhost:4097",
  apiKey: process.env.TRACING_API_KEY ?? "local-dev",
  failSilently: true,
  flushIntervalMs: 2000,
  maxQueueSize: 50,
});

export async function runAgent(input: string) {
  const session = await tracing.startTrace({
    projectId: process.env.QWERY_PROJECT_ID ?? "my-agent",
    agentVersion: process.env.AGENT_VERSION ?? "dev",
    modelName: process.env.AGENT_MODEL ?? "unknown",
    input,
    metadata: {
      runtime: "node",
    },
  });

  try {
    const llm = tracedLLM(callModel, session, {
      name: process.env.AGENT_MODEL ?? "llm",
      extractTokenUsage: (result) => result.usage
        ? {
            promptTokens: result.usage.prompt_tokens ?? 0,
            completionTokens: result.usage.completion_tokens ?? 0,
            totalTokens: result.usage.total_tokens ?? 0,
          }
        : null,
      extractOutput: (result) => result.text ?? result,
    });

    const search = tracedTool(searchDatabase, session, { name: "searchDatabase" });
    const context = await search({ query: input });
    const output = await llm({ input, context });

    session.complete({ output });
    return output;
  } catch (error) {
    session.fail({
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    await tracing.flush();
  }
}
```

## Where To Place It

- Web server: create a trace inside the request handler or route action.
- Agent service: create a trace around the top-level `run`, `invoke`, `chat`, or `execute` method.
- CLI/script: create a trace around `main`, and call `flush` or `shutdown` before process exit.
- Queue worker: create a trace per job.
- Multi-turn chat: pass a stable `conversationId` when calling `startTrace`.

## Step Mapping

- LLM/model/provider call: `tracedLLM` or `session.addLlmStep`.
- Tool/function/database/API call: `tracedTool` or `session.addToolStep`.
- Retrieval/vector/search/rerank: `tracedRetriever` or `session.addRetrievalStep`.
- Planning, parsing, validation, or custom work: `session.addStep({ type: "reasoning" | "custom", ... })`.

## Token Usage

Normalize provider token fields into:

```ts
{
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}
```

If the provider does not return usage, omit it or return `null`.

