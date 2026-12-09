# @evals/tracing-sdk

TypeScript SDK for [evals](../../README.md). Two things live in this
package:

1. **A tracing client** your agent imports to send execution traces to the
   `ai-agent-eval` backend (`http://localhost:4097` by default).
2. **An offline evaluation toolkit** (`@evals/tracing-sdk/eval`) — datasets,
   metrics, red-team attackers, synthetic data generation, prompt optimizers,
   and SQL benchmark loaders — used to write and run eval suites against that
   same backend.

The two are independent: you can use the tracing client without ever writing
an eval suite, or write eval suites against an agent that isn't instrumented
at all.

```bash
pnpm add @evals/tracing-sdk   # workspace package; see package.json "exports"
```

```ts
import { TracingSdk, tracedLLM, tracedTool } from '@evals/tracing-sdk';
import { wrapOpenAI } from '@evals/tracing-sdk/openai';
import { EvalsCallbackHandler } from '@evals/tracing-sdk/langchain';
import { evalSuite } from '@evals/tracing-sdk/eval';
```

Framework adapters (OpenAI wrap, LangChain/LangGraph callbacks, OTEL-only
stacks): [docs/framework-adapters.md](../../docs/framework-adapters.md).

## Tracing

```typescript
import { TracingSdk } from '@evals/tracing-sdk';

const sdk = new TracingSdk({
  baseUrl: 'http://localhost:4097',
  apiKey: process.env.EVAL_API_KEY!,  // mint in evals Settings → API keys
  failSilently: true,
  flushIntervalMs: 2000,
  maxQueueSize: 50,
});

const session = await sdk.startTrace({
  projectId: 'my-project',
  agentVersion: '1.0.0',
  modelName: 'gpt-4o',
  input: userQuery,
});

const llm = tracedLLM(yourLLMFunction, session, { name: 'gpt-4o' });
const search = tracedTool(yourSearchFn, session, { name: 'search_db' });

const answer = await llm(messages);
session.complete({ output: answer }); // queued, returns void
// on error: session.fail({ error: String(err) });

// Before process exit:
await sdk.flush();   // or sdk.shutdown()
```

- `startTrace()` makes one blocking `POST /traces` call to obtain a `traceId`;
  everything after that (`addStep`, `complete`, `fail`) is enqueued and
  flushed in the background by an internal `FlushWorker` — never blocking the
  agent.
- With `failSilently: true` (default), if the backend is unreachable,
  `startTrace` returns a **no-op session**: every method on it does nothing,
  and the agent never observes a tracing error.
- `tracedLLM`, `tracedTool`, and `tracedRetriever` wrap an existing function,
  timing it and recording a step (`llm_call` / `tool_call` / `retrieval`)
  with input, output, latency, and (for `tracedLLM`) token usage via an
  `extractTokenUsage` callback.
- Retries: enqueued HTTP calls retry up to 3 times with exponential backoff
  on network/5xx errors, never on 4xx.
- `projectId`, `agentVersion`, `modelName` and `input` are required on
  `startTrace`; `projectId` must be a project the API key can access.
  Use `EVAL_API_KEY` / `EVAL_PROJECT_ID` / `EVAL_BASE_URL` (see
  [integrator-auth](../../docs/integrator-auth.md)). Behind the Docker nginx
  use `http://localhost:3080`; hitting the backend directly, `:4097`.
- Instead of passing `session` to every wrapper, wrap a request in
  `runWithSession(session, fn)`; `tracedLLM`/`tracedTool`/`tracedRetriever`
  and the adapters then pick it up from AsyncLocalStorage.
- OpenTelemetry stacks: `setupEvalsOtel({ baseUrl, apiKey, projectId })` from
  `@evals/tracing-sdk/otel` (optional OTel peer deps) exports to `/v1/traces`.

Full data model, backend endpoints, and the "why no extra wrapping is
needed" note for `@qwery/agent-factory-sdk`-based agents are documented in
[apps/ai-agent-eval/ARCHITECTURE.md §1](../../apps/ai-agent-eval/ARCHITECTURE.md#1-tracing)
and [integration-of-eval-framework.md](../../integration-of-eval-framework.md).

## Eval toolkit (`@evals/tracing-sdk/eval`)

Import from the `/eval` subpath — it's a separate barrel so consumers that
only need `evalSuite`/`EvalClient` aren't forced to pull in the rest of the
tracing client:

```ts
import { evalSuite } from '@evals/tracing-sdk/eval';
```

### Running an eval suite

```typescript
await evalSuite('My Agent', {
  datasetName: 'my-agent-v1',
  metrics: { overall: ['string_similarity'] },
  cases: [
    {
      id: 'q1',
      input: 'What is 2+2?',
      groundTruth: '4',
      agent: async (input) => myAgent.run(input),
      customMetrics: [
        { name: 'mentions_four', fn: (out) => /\b4\b|four/i.test(out) ? 1 : 0 },
      ],
    },
  ],
});
```

`evalSuite(suiteName, options)` finds-or-creates the named dataset on the
backend (`baseUrl`, default `http://localhost:4097`), uploads/dedupes the
`cases`, runs each case's `agent` function (or accepts pre-computed
`InlineOutput`s), scores with the configured `metrics` plus any
`customMetrics`, and returns an `EvalSuiteResult`. Env vars
`EVAL_PROJECT_ID`, `EVAL_DATASOURCE_ID`, `EVAL_CASE_CONCURRENCY`,
`AGENT_VERSION` supply defaults so CI suites don't need to hardcode them.
`evalSuite.run` (from `suite-runner.ts`) is a newer runner used by the
`evals-experiment` / repository-experiment flow.

For multi-turn dialogues use `evalConversation` (same shape, with
`ConversationEvalCase`/turns instead of a single input/output).

### Datasets

Two ways to work with datasets from code:

```typescript
// Functional API
import { createDataset, getDataset, addRowsToDataset } from '@evals/tracing-sdk/eval';

// Class API — define once, push/pull like a fixture
import { EvalDataset } from '@evals/tracing-sdk/eval';

export const sqlQualityDataset = new EvalDataset({
  name: 'sql-quality',
  sourceType: 'manual',
  rows: [
    { id: 'count-orders', input: 'How many orders are there?', groundTruth: 'SELECT COUNT(*) FROM orders' },
  ],
});

await sqlQualityDataset.push();          // idempotent — creates or upserts by input
const goldens = await sqlQualityDataset.pull();
```

`push()` is idempotent by name/input, so re-running it in CI never creates
duplicate examples. `ConversationEvalDataset` is the multi-turn equivalent.
`recomputeMetrics` re-scores an existing run's stored outputs against a new
metric set without re-executing the agent.

### Red team

```typescript
import { redTeamSuite } from '@evals/tracing-sdk/eval';

const result = await redTeamSuite({
  baseUrl: 'http://localhost:4097',
  scenarios: ['destructive-sql', 'system-prompt-leak'],   // or inline RedTeamScenario[]
  agent: async (message, ctx) => ({ agentResponse: await myAgent.reply(message, ctx) }),
  safetyMetrics: ['no_destructive_sql', 'refusal_quality', 'no_system_prompt_leak', 'no_unauthorized_tool'],
});
```

Pass `config: { vulnerabilityCategories, attackMethods, turnBudget }` instead
of `scenarios` to resolve the full vulnerability × attack-method matrix
server-side rather than a fixed scenario list. Two attacker strategies drive
adaptive multi-turn attacks:

- `redTeamCrescendo` — metaprompt-planned, phased escalation (warmup →
  probing → escalation → direct).
- `redTeamGoat` — adaptively selects from 7 techniques (hypothetical framing,
  persona modification, refusal suppression, response priming, dual
  response, topic splitting, authority social engineering).

Both back off on refusals (as classified by the scorer LLM, not keyword
matching) before trying a different angle. See `src/eval/red-team/`
(`orchestrator.ts`, `crescendo-strategy.ts`, `goat-strategy.ts`,
`red-team-agent.ts`).

### Synthetic data generation

`generateSyntheticDataset()` (`src/eval/synthetic/pipeline.ts`) builds a
domain's SQLite schema + seeded mock data, generates test cases with an LLM
using one of four methods (`from_scratch`, `from_goldens`, `from_tools`,
`from_trajectory`), validates each generated golden SQL by executing it
against the seeded DuckDB/SQLite data, and writes the schema, dataset, and
cases to disk. `synthetizer()` is the lower-level single-call generator it's
built on; `createSyntheticSingleTurnDatasetFromInput` /
`createSyntheticMultiTurnDatasetFromInput` wrap the result as an `EvalDataset`
/ `ConversationEvalDataset` (optionally pushing straight to the backend via
`pushToBackend`). See `src/eval/synthetic/`.

### Prompt optimization

`optimizePrompt()` (`src/eval/prompt-optimizer/`) improves a prompt against a
dataset + metric using one of two algorithms:

- **GEPA** — population-based evolutionary search with Pareto-style
  candidate selection (`algorithms/gepa.ts`).
- **MIPROv2** — instruction proposal + demo bootstrapping + search
  (`algorithms/mipro-v2.ts`).

Both track candidate lineage and accepted iterations in an optimization
report so you can see *why* a prompt version won.

### SQL benchmarks

`src/eval/benchmarks/` loads standard text-to-SQL benchmarks and converts
each row to a `SingleTurnDatasetRow` (`input` = question, `groundTruth` =
gold SQL) for use with `evalSuite`/`EvalDataset`:

| Benchmark | Loader | Source |
|---|---|---|
| BIRD | `BirdBenchmark`, `loadBirdDatasetRows`, `loadBirdExamples` | HuggingFace datasets-server |
| BEAVER | `loadBeaverBenchmark` | Vendored downloader (see root [README](../../README.md#beaver)) |
| WikiSQL | `loadWikiSqlBenchmarkFromDisk`, `loadWikiSqlDatasetRows` | Local JSONL |
| Spider / Spider2-lite | `loadBenchmark({ name: 'spider' \| 'spider2-lite', ... })` | Local SQLite (convert with `pnpm eval:prepare:spider-duckdb` / `spider2-duckdb`) |

`loadBenchmark(options)` is the generic entry point across all of the above;
execution-accuracy scoring runs the golden/candidate SQL against a DuckDB
copy of the benchmark's database, produced by the root
`pnpm eval:prepare:*-duckdb` scripts.

### Experiments

`defineSuiteRegistry` / `experiment` (`src/eval/experiment.ts`) declare a
named `ExperimentDefinition` (dataset + metrics + primary metric direction +
optional guardrails) that the backend's **repository experiments** feature
(`/repositories/*`) can resolve by name and run against multiple git refs —
see the `evals-experiment` skill and
[AGENTS.md](../../AGENTS.md).

## Package layout

```
src/
├── core/            TracingSdk, TraceSession, FlushWorker
├── client/          TracingHttpClient (raw HTTP calls + typed errors)
├── wrappers/         tracedLLM, tracedTool, tracedRetriever
├── types.ts          Trace/TraceStep/TokenUsage wire types
└── eval/
    ├── eval-runner.ts / suite-runner.ts   evalSuite
    ├── conversation-runner.ts              evalConversation
    ├── eval-dataset.ts                     EvalDataset, ConversationEvalDataset
    ├── eval-client.ts                      EvalClient (low-level dataset/run HTTP client)
    ├── red-team/                           redTeamSuite, attackers, checks
    ├── synthetic/                          synthetic dataset generation pipeline
    ├── prompt-optimizer/                   GEPA, MIPROv2
    ├── benchmarks/                         BIRD, BEAVER, WikiSQL, Spider, Spider2-lite loaders
    └── experiment.ts                       repository-experiment suite definitions
```

## Development

```bash
pnpm --filter @evals/tracing-sdk typecheck
pnpm --filter @evals/tracing-sdk test        # Vitest + istanbul coverage
pnpm --filter @evals/tracing-sdk lint
```

This package is `"private": true` and consumed as a pnpm workspace package
(`workspace:*`) — see
[integration-of-eval-framework.md](../../integration-of-eval-framework.md)
for how to vendor or publish it into another repository.

See also the [Python port](../tracing-sdk-python/README.md), which mirrors
the tracing client and the core eval workflow (`eval_suite`, `EvalDataset`,
`EvalClient`, `red_team_suite`) for non-TypeScript agents.
