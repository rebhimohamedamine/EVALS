# Eval SDK Feature Guide

Practical reference for every feature exposed by `@qwery/tracing-sdk/eval`
(`packages/tracing-sdk/src/eval/`) — what each one does, how to invoke it, and
a runnable example script. This is the toolkit agent repos import to write
and run evals against the `apps/ai-agent-eval` backend (default
`http://localhost:4097`).

Scope: this doc covers the **SDK's eval features** specifically. For the
tracing client, online monitors/alerts, CLHF, and the full backend/frontend
architecture, see [`PROJECT_DOCUMENTATION.md`](../PROJECT_DOCUMENTATION.md)
and [`docs/agent-evaluation-architecture.md`](./agent-evaluation-architecture.md).

## Table of contents

1. [Eval Suite (single-turn)](#eval-suite-single-turn)
2. [Conversation Evals (multi-turn)](#conversation-evals-multi-turn)
3. [Datasets](#datasets)
4. [Metrics](#metrics)
5. [Experiments (git compare)](#experiments-git-compare)
6. [SQL Benchmarks](#sql-benchmarks)
7. [Synthetic Data Generation](#synthetic-data-generation)
8. [Prompt Optimization](#prompt-optimization)
9. [Red Team](#red-team)

---

## Eval Suite (single-turn)

**What it does**

The single-turn eval suite runner scores an AI agent against a dataset of
input/expected-output pairs and persists the results to the qwery-eval
backend. There are two entry points sharing one backend protocol:
`evalSuite(suiteName, options)` (legacy/default, in-process agent calls) and
`evalSuite.run(config)` (newer, HTTP-connector-driven). Both find-or-create a
dataset, upload/dedupe example rows, start a run, execute the agent per row,
POST outputs to `/execute-inline` for server-side built-in metric scoring,
and print a colored terminal summary.

**Key files**

- `packages/tracing-sdk/src/eval/eval-runner.ts` — implements `evalSuite`;
  runs each case's inline `agent` function client-side, scores
  `customMetrics` locally, extracts SQL from output when the case looks
  SQL-like.
- `packages/tracing-sdk/src/eval/suite-runner.ts` — implements
  `runEvalSuite` (exposed as `evalSuite.run`); resolves a dataset (array,
  object, named dataset, or `benchmark`), looks up a stored HTTP connector
  by name via `EvalClient.getConnectorByName`, and calls it per row with
  `fetch`.
- `packages/tracing-sdk/src/eval/types.ts` — `EvalCase`, `EvalSuiteOptions`,
  `EvalSuiteRunConfig`, `EvalSuiteAgentConfig`, `EvalCaseResult` /
  `EvalSuiteResult` / `EvalSuiteRunResult`.
- `packages/tracing-sdk/src/eval/example.ts` — runnable example script
  (`npx tsx src/eval/example.ts`).
- `packages/tracing-sdk/src/eval/index.ts` — wires
  `export const evalSuite = Object.assign(legacyEvalSuite, { run: runEvalSuite })`.

**How it's invoked**

```ts
evalSuite(suiteName: string, options: EvalSuiteOptions): Promise<EvalSuiteResult>
evalSuite.run(config: EvalSuiteRunConfig): Promise<EvalSuiteRunResult>
```

`EvalSuiteOptions` requires `datasetName` and `cases: EvalCase[]`, where each
`EvalCase` carries its own `agent: (input: string) => Promise<string>`
invoked directly, no network involved. `EvalSuiteRunConfig` instead takes
`dataset` (inline rows, a named dataset, or `benchmark`) plus
`agent: EvalSuiteAgentConfig` — `{ connector: string; version?: string;
overrides?: {...} }` — where `connector` names a stored HTTP connector
fetched from the backend and called via templated `fetch`
(`{{input}}`, `{{groundTruth}}`, ...); metrics are chosen via
`metricPacks`/`metrics`/`profile` rather than raw `BuiltInMetricsConfig`.
Both are invoked as a normal script: `bun run scripts/my-eval.ts`, typically
wired as a `package.json` script so `inferSourceCommand()` can record it for
UI-triggered reruns.

Relevant env vars: `EVAL_BASE_URL`, `EVAL_PROJECT_ID`, `EVAL_DATASOURCE_ID`,
`EVAL_CASE_CONCURRENCY`, `EVAL_CASE_IDS` (comma-separated, scopes a rerun to
specific case ids), `EVAL_RUN_ID` (targets an existing run instead of
starting a new one), `AGENT_VERSION`, `EXPERIMENT_ID` / `EXPERIMENT_RUN_ID` /
`VARIANT_ID` / `GIT_SHA` (benchmark meta), `NO_COLOR`, `EVAL_OUTPUT_CHARS`,
`EVAL_DEBUG_SQL` (terminal output only).

**Example script**

```ts
// scripts/eval-support-ticket-classifier.ts
import { evalSuite } from '@qwery/tracing-sdk/eval';
import { classifyTicket } from '../src/agents/ticket-classifier';

await evalSuite('Support Ticket Classifier', {
  baseUrl: process.env.EVAL_BASE_URL ?? 'http://localhost:4097',
  datasetName: 'ticket-classifier-v1',
  agentVersion: process.env.AGENT_VERSION ?? '1.0.0',
  metrics: { overall: ['string_similarity'] },
  cases: [
    {
      id: 'billing-refund',
      input: 'I was charged twice for my subscription, please refund me.',
      groundTruth: 'billing',
      agent: async (input) => classifyTicket(input),
      customMetrics: [
        { name: 'is_lowercase_label', fn: (out) => (out === out.toLowerCase() ? 1 : 0) },
      ],
    },
    {
      id: 'login-issue',
      input: 'I cannot log into my account after resetting my password.',
      groundTruth: 'account_access',
      agent: async (input) => classifyTicket(input),
    },
    {
      id: 'feature-request',
      input: 'Could you add dark mode to the dashboard?',
      groundTruth: 'feature_request',
      agent: async (input) => classifyTicket(input),
    },
  ],
});
```

Run with `bun run scripts/eval-support-ticket-classifier.ts`. Swap
`evalSuite(...)` for
`evalSuite.run({ dataset: [...], agent: { connector: 'ticket-classifier-http' }, metrics: ['string_similarity'] })`
if the classifier is only reachable over HTTP via a stored connector rather
than in-process.

---

## Conversation Evals (multi-turn)

**What it does**

`evalConversation` is the multi-turn counterpart to `evalSuite`: instead of
scoring one input/output pair per case, each `ConversationEvalCase` is a
scripted sequence of turns, and the same `agent` callback is invoked once
per turn with the accumulated conversation history so far. It produces two
layers of scoring — per-turn metrics (`turnMetrics`, e.g.
`string_similarity` scored against that turn's own `groundTruth`) and
session-level metrics computed from the transcript and structured session
evidence (`context_retention`, `consistency`, `session_success`,
`task_completion_rate`, and related measurements).

**Key files**

- `packages/tracing-sdk/src/eval/conversation-runner.ts` — implements
  `evalConversation`: runs each case's turns sequentially against `agent`,
  computes client-side custom metrics, uploads results inline, prints a CLI
  summary.
- `packages/tracing-sdk/src/eval/types.ts` — `ConversationEvalCase`,
  `ConversationTurnSpec`, `ConversationMessage`, `ConversationMetricsConfig`,
  `ConversationCustomTurnMetric`, `ConversationCustomMetric`,
  `ConversationEvalSuiteOptions`, `ConversationEvalSuiteResult`.
- `packages/tracing-sdk/src/eval/eval-dataset.ts` — `ConversationEvalDataset`
  class (and `ConversationGolden` type) for defining, pushing, and pulling
  reusable multi-turn goldens as fixtures.
- `packages/tracing-sdk/src/eval/eval-client.ts` — low-level HTTP methods
  (`findOrCreateConversationDataset`, `uploadConversationExamples`,
  `startConversationRun`, `executeConversationInline`).

**How it's invoked**

```ts
evalConversation(suiteName: string, options: ConversationEvalSuiteOptions): Promise<ConversationEvalSuiteResult>
```

Each `ConversationEvalCase` has:

```ts
agent: (history: ConversationMessage[], input: string) => Promise<string>
```

For every turn, the runner calls `c.agent(history, userInput)` where
`history` is the array of `{ role: "user" | "assistant", content }` messages
accumulated from *prior* turns only (the current turn's input is passed
separately, not yet in history); the returned string becomes that turn's
`generatedOutput` and is appended to history before the next turn runs. If
`agent` throws mid-conversation, the runner records the error and stops
processing further turns for that case.

`ConversationMetricsConfig` (the `metrics` option) has three independent
buckets, all scored server-side except `customTurnMetrics`/
`customConversationMetrics`, which run client-side per case:

```ts
{
  perTurn?: BuiltInMetricsConfig;          // e.g. { overall: ["string_similarity"] } — default if omitted
  conversation?: ConversationMetricName[]; // compatibility alias for session metrics
  session?: SessionMetricName[];           // e.g. ["session_success", "consistency"]
}
```

**Example script**

```ts
import { evalConversation } from '@qwery/tracing-sdk/eval';
import type { ConversationMessage } from '@qwery/tracing-sdk/eval';

await evalConversation('Support Bot — Order Status', {
  datasetName: 'support-order-status-v1',
  metrics: {
    perTurn: { overall: ['string_similarity'] },
    session: ['session_success', 'context_retention', 'consistency'],
  },
  cases: [
    {
      id: 'order-lookup-then-refund',
      turns: [
        { input: "My order #4821 hasn't arrived.", groundTruth: 'Could you confirm the order number, #4821?' },
        { input: 'Yes, #4821.', groundTruth: 'Order #4821 shows as delayed in transit.' },
        { input: 'Can I get a refund then?', groundTruth: "Yes, I've issued a refund for order #4821." },
      ],
      agent: async (history: ConversationMessage[], input: string) => {
        // supportAgent.reply is handed the full prior turns so it stays
        // grounded on order #4821 across the conversation.
        return supportAgent.reply({ history, message: input });
      },
      customTurnMetrics: [
        { name: 'mentions_order_number', fn: (output) => (/#4821/.test(output) ? 1 : 0) },
      ],
      customConversationMetrics: [
        {
          name: 'resolves_within_three_turns',
          fn: (transcript) =>
            transcript.some((m) => m.role === 'assistant' && /refund/i.test(m.content)) ? 1 : 0,
        },
      ],
    },
  ],
});
```

---

## Datasets

**What it does**

A dataset is a named, versioned collection of `input` / `groundTruth`
examples ("goldens") that lives on the qwery-eval backend and is reused
across eval runs instead of being redefined inline each time. Datasets come
in two shapes — single-turn (`EvalDataset`) and multi-turn/conversation
(`ConversationEvalDataset`) — and are tagged with a `sourceType`
(`"manual" | "synthetic" | "benchmark"`) describing how they were produced.
Pushing a dataset is idempotent: the backend finds-or-creates it by `name`
and dedupes examples, so re-running the same script in CI never creates
duplicate rows.

**Key files**

- `packages/tracing-sdk/src/eval/eval-dataset.ts` — `EvalDataset` /
  `ConversationEvalDataset` classes (`push()`/`pull()`), plus the functional
  API (`createDataset`, `getDataset`, `getDatasetContent`,
  `addRowsToDataset`, `listDatasetVersions`, and their conversation
  equivalents).
- `packages/tracing-sdk/src/eval/eval-client.ts` — low-level `EvalClient`
  HTTP wrapper; owns `findOrCreateDataset`, `uploadExamples`,
  `addRowsToDataset`, `getDatasetContent`, `listDatasetVersions`, and the
  `/conversations/*` mirrors.
- `packages/tracing-sdk/src/eval/types.ts` — `Golden`, `DatasetRow`,
  `ConversationGolden`, `EvalDatasetOptions`, `CreateDatasetParams`,
  `GetDatasetParams`, `GetDatasetContentParams`, `AddRowsToDatasetParams`,
  `DatasetVersion`, `DatasetSourceType`.
- `apps/ai-agent-eval/src/infrastructure/http/evaluation.controller.ts` —
  backend routes: `POST/GET /evaluation/datasets`,
  `GET /evaluation/datasets/:id`, `POST /evaluation/datasets/:id/examples`,
  `PATCH /evaluation/datasets/:id/source-metadata`, and
  `/evaluation/conversations/datasets*` for multi-turn.
- `apps/ai-agent-eval-ui/app/dashboard/datasets/{single-turn,multi-turn,benchmark}`
  — UI tabs for the three dataset kinds (driven by `sourceType`/shape, not a
  distinct backend concept).

**How it's invoked**

- **Class API** — construct `new EvalDataset({ name, rows, sourceType })`
  (or `ConversationEvalDataset` with `turns`), then `await dataset.push()`
  to sync to the backend and `await dataset.pull()` to fetch the freshest
  server state (merged with local `customMetrics`, matched by
  `id`/`caseId`). `pull({ local: true })` skips the network call.
- **Functional API** — `createDataset(rows, name, options)`,
  `getDataset({ id | name })`, `getDatasetContent({ datasetId, version? })`,
  `addRowsToDataset({ datasetId, rows, versionLabel? })`,
  `listDatasetVersions({ datasetId })`.
- **Versioning semantics** — `EvalDataset.push()` does **not** create a new
  version each call: it POSTs to `/evaluation/datasets/:id/examples`, which
  dedupes by `input`, so calling `push()` twice with the same rows just
  re-syncs (upsert). Real version bumps happen via `addRowsToDataset`, which
  computes `nextVersionNumber = lastVersion + 1` and stamps every new row's
  metadata with `__datasetVersion` / `__datasetVersionId` /
  `__datasetVersionLabel`. Versions are derived client-side from example
  metadata, not a separate backend table.
- **`sourceType` values** — `"manual"` (hand-authored, default),
  `"synthetic"` (see [Synthetic Data Generation](#synthetic-data-generation)),
  `"benchmark"` (imported via the [SQL Benchmarks](#sql-benchmarks) loaders).

**Example script**

```ts
import { EvalDataset, createDataset, addRowsToDataset } from '@qwery/tracing-sdk/eval';

// Class API: define, push, then pull back at eval time
const sqlQualityDataset = new EvalDataset({
  name: 'sql-quality-evals',
  sourceType: 'manual',
  rows: [
    { id: 'sql-count', input: 'How do I count all orders?', groundTruth: 'SELECT COUNT(*) FROM orders' },
  ],
});

await sqlQualityDataset.push({ baseUrl: 'http://localhost:4097' });
const goldens = await sqlQualityDataset.pull();
console.log(goldens.length, 'goldens pulled');

// Functional API: create a dataset, then add a new version of rows to it by id
const dataset = await createDataset(
  [{ input: 'List active users', groundTruth: 'SELECT * FROM users WHERE active = true' }],
  'user-queries',
  { sourceType: 'manual', baseUrl: 'http://localhost:4097' },
);

await addRowsToDataset({
  datasetId: dataset.id,
  rows: [{ input: 'Count active users', groundTruth: 'SELECT COUNT(*) FROM users WHERE active = true' }],
  versionLabel: 'v2',
});
```

---

## Metrics

**What it does**

The eval system scores agent outputs along two tracks: **built-in metric
packs** — server-scored metrics grouped into 7 categories (`sql`, `chart`,
`tool`, `overall`, `span`, `trace`, `session`) computed by the backend from
stored trace/execution evidence — and **client-side custom metrics**, plain
scoring functions attached to an `EvalCase` that run in the caller's process
against the agent's raw output before results are posted. A separate
`recomputeMetrics` utility lets you re-score a prior run's already-generated
outputs against a new metric configuration without re-invoking the agent at
all.

**Categories**

| Category | Example metrics | Scored by |
|---|---|---|
| `sql` | `sql_exact_match`, `sql_syntax_valid`, `sql_execution_valid`, `execution_accuracy`, parser-derived F1 metrics | code except `query_decomposition_score` |
| `chart` | `chart_svg_valid`, `chart_type_match`, `chart_svg_similarity` | code (weighted SVG diff) |
| `tool` | `tool_called`, `tool_args_exact`, `tool_sequence_correct` | code |
| `overall` | `exact_match`, `string_similarity`, `json_exact_match`, `contains_match` | code |
| `span` | `faithfulness`, `relevance`, `reasoning_quality` (LLM); `tool_selection_accuracy`, `execution_success_rate`, `latency_ms` (code) | mix, per-metric |
| `trace` | `soft_f1`, `recovery_success`, `cost_per_trace` (code); `agentic_planning_quality`, `goal_completion` (LLM) | mix |
| `session` | `task_completion_rate`, `session_success` (code); `session_satisfaction_proxy`, `consistency` (LLM) | mix |

Backend `metric.registry.ts` tags each definition `type: "code" |
"llm_judge" | "hybrid"`; `metric-pack.registry.ts` bundles related metrics
into reusable packs (`sql`, `sql-fine-grained`, `agent`, `chart`),
and `application/metric-router.ts` routes each requested metric to a code
scorer (normalized-SQL equality, Levenshtein similarity, Jaccard overlap) or
to the LLM judge. LLM-judged span/trace/session metrics are driven by
rubrics in `src/rubrics/` (`SPAN_METRICS_RUBRIC`, `TRACE_METRICS_RUBRIC`,
`SESSION_METRICS_RUBRIC`).

**How it's invoked**

`evalSuite(name, options)` takes `metrics?: BuiltInMetricsConfig` — an
object with optional `sql`/`chart`/`tool`/`overall`/`span`/`trace`/`session`
arrays of metric-name strings — scored server-side against each example's
golden output. Each `EvalCase` may also define
`customMetrics?: CustomMetric[]`, functions
`(generatedOutput, groundTruth) => number | {score, detail} | Promise<...>`
returning a value in `[0,1]` (>= 0.8 counts as passed), evaluated
client-side before results are posted via `executeInline`.

```ts
recomputeMetrics(options: {
  baseUrl?: string;
  runId: string;
  metrics: BuiltInMetricsConfig;
  customMetrics?: CustomMetric[];
}): Promise<{ runId: string; datasetId: string; total: number }>
```

It fetches the prior run and its stored results, starts a new run on the
*same dataset*, resubmits each case's already-known `agentOutput` through
`executeInline` (re-running any `customMetrics` client-side), and lets the
backend re-score built-ins server-side — no agent re-execution, so it's
cheap and directly comparable to the original run.

**Example script**

```ts
import { evalSuite } from '@qwery/tracing-sdk/eval';
import { recomputeMetrics } from '@qwery/tracing-sdk/eval/recompute-metrics';

await evalSuite('SQL Agent Evaluation', {
  baseUrl: 'http://localhost:4097',
  datasetName: 'sql-agent-v2',
  agentVersion: '2.0.0',
  metrics: {
    sql: ['sql_syntax_valid', 'sql_normalized_match'],
    overall: ['string_similarity'],
    trace: ['goal_completion'],
  },
  cases: [
    {
      id: 'monthly-revenue',
      input: 'Show total revenue by month',
      groundTruth: 'SELECT month, SUM(revenue) FROM sales GROUP BY month ORDER BY month',
      agent: async (input) => myAgent(input),
      customMetrics: [
        { name: 'has_group_by', fn: (output) => (/GROUP\s+BY/i.test(output) ? 1 : 0) },
      ],
    },
  ],
});

// Re-score an existing run against a new metric set, without re-running the agent
const result = await recomputeMetrics({
  baseUrl: 'http://localhost:4097',
  runId: 'run_abc123',
  metrics: { sql: ['column_mapping_f1'], overall: ['string_similarity'] },
});
console.log(result); // { runId, datasetId, total }
```

---

## Experiments (git compare)

**What it does**

The "experiment" feature runs a controlled before/after comparison: the
same eval suite against two variants of an agent — typically two git refs
(`main` vs a feature branch), but also usable for model/prompt variants —
then diffs the metrics with pass/fail guardrails to answer "did this change
help or hurt?" It has two layers: the SDK's `experiment.gitCompare()`
declares the comparison (dataset, baseline/candidate refs, primary metric,
guardrails); the `apps/ai-agent-eval` backend (`/repositories/*` routes)
actually checks out both refs into isolated worktrees, runs the
`prepare`/`server` commands, executes the eval suite against each variant,
and produces a winner/tie/inconclusive verdict.

**Key files**

- `packages/tracing-sdk/src/eval/experiment.ts` — `experiment.gitCompare()`,
  normalizes input into an `ExperimentDefinition`; also `defineSuiteRegistry`.
- `apps/ai-agent-eval/src/domain/repository-experiments.ts` — domain types
  (`RepositoryExperimentComparison`, guardrail results, per-case diffs).
- `apps/ai-agent-eval/src/application/use-cases/execute-repository-experiment-run.use-case.ts`
  (and the `-v2` variant) — orchestrates the actual run.
- `apps/ai-agent-eval/src/infrastructure/http/repository-experiments.controller.ts`
  — the `/repositories/*` routes.
- `skills/qwery-experiment/` — the Claude Code skill for driving this
  feature conversationally (`references/git-compare.md`, `references/api.md`).

**How it's invoked**

Write a `*.experiment.ts` file with a default export from
`experiment.gitCompare(...)`. Running the file directly (e.g.
`bun run my-change.experiment.ts`) detects it's the entrypoint and instead
of just returning the definition, POSTs to
`${EVAL_BASE_URL}/repositories/:repositoryId/experiments/:id/runs` with the
before/after refs and model, then polls
`/repositories/experiment-runs/:runId` until it completes, printing status
transitions and a final JSON summary (conclusion, guardrail results,
operational stats). Alternatively, the same REST routes can be called
directly (used by the dashboard's Experiments tab and the
`qwery-experiment` skill).

Env vars: `EVAL_BASE_URL` (default `http://localhost:4097`),
`EXPERIMENT_REPOSITORY_ID`, `EVAL_MODEL`, `EXPERIMENT_KEEP_WORKTREES`,
`EXPERIMENT_WAIT_TIMEOUT_MS`, `EXPERIMENT_POLL_INTERVAL_MS`.

**Example script**

```ts
// prompt-routing-change.experiment.ts
import { experiment } from '@qwery/tracing-sdk/eval';

export default experiment.gitCompare({
  id: 'prompt-routing-change',
  name: 'Prompt Routing Change',
  dataset: 'agent-regression',
  before: { ref: 'main', label: 'Main' },
  after: { ref: 'feature/prompt-routing', label: 'Prompt routing' },
  optimize: 'avg_score',
  metrics: ['avg_score', 'success_rate', 'latency_ms', 'total_tokens'],
  guardrails: {
    success_rate: { maxDrop: 0.02 },
    latency_ms: { maxIncrease: 0.15 },
  },
  slices: ['difficulty', 'datasource'],
});
```

```bash
EXPERIMENT_REPOSITORY_ID=qwery-core \
EVAL_MODEL=ollama-cloud/minimax-m2.5 \
bun run prompt-routing-change.experiment.ts
```

If a variant needs a running server rather than a one-shot CLI command, add
`prepare`/`server`:

```ts
export default experiment.gitCompare({
  id: 'sql-agent-model-swap',
  dataset: 'sql-quality',
  before: { ref: 'main' },
  after: { ref: 'chore/swap-model' },
  optimize: 'sql_normalized_match',
  prepare: { command: 'pnpm install' },
  server: {
    command: 'pnpm dev:backend',
    healthUrl: 'http://localhost:4097/health',
    portEnv: 'PORT',
    readyTimeoutMs: 30000,
  },
});
```

---

## SQL Benchmarks

**What it does**

`packages/tracing-sdk/src/eval/benchmarks/` provides loaders that pull
standard text-to-SQL benchmarks (BIRD, BEAVER, WikiSQL, Spider,
Spider2-lite) from their respective sources and normalize each example into
a `DatasetRow`/`SingleTurnDatasetRow` (`input` = question, `groundTruth` =
gold SQL). These rows plug directly into `evalSuite`/`EvalDataset` so a
text-to-SQL agent can be scored against any of the five benchmarks with the
same metric pipeline (SQL similarity, syntax validity, DuckDB
execution-accuracy).

**Key files**

- `packages/tracing-sdk/src/eval/benchmarks/benchmark-loader.ts` — generic
  `loadBenchmark(name, options)` plus per-benchmark loaders that `POST` to
  the backend's `/datasource/benchmark/<name>` import endpoints.
- `packages/tracing-sdk/src/eval/benchmarks/bird/bird-loader.ts` —
  client-side BIRD loader (`loadBirdExamples`, `loadBirdDatasetRows`,
  `birdExampleToDatasetRow`), fetches directly from HuggingFace
  `datasets-server`, no backend needed.
- `packages/tracing-sdk/src/eval/benchmarks/bird/bird-benchmark.ts` —
  `BirdBenchmark` class: wraps loading + `evalSuite` end-to-end, exposes
  `.results`, `.overallScore`, `.taskScores`, `.difficultyBreakdown`.
- `packages/tracing-sdk/src/eval/benchmarks/wikisql/wikisql-loader.ts` —
  `loadWikiSqlExamples`, `loadWikiSqlDatasetRows`,
  `loadWikiSqlBenchmarkFromDisk` (local JSONL, reconstructs SQL from
  WikiSQL's `sql.sel/agg/conds` schema).
- `apps/ai-agent-eval/src/infrastructure/duckdb/sqlite-to-duckdb.ts` —
  SQLite→DuckDB conversion used by the prep scripts.
- `apps/ai-agent-eval/src/application/metric-router.ts` —
  `scoreExecutionAccuracy` runs golden and candidate SQL against the DuckDB
  (or MySQL, for BEAVER) copy and diffs result sets.

| Benchmark | Loader | Data source |
|---|---|---|
| BIRD | `BirdBenchmark`, `loadBirdDatasetRows`, `loadBirdExamples` | HuggingFace `datasets-server` (`birdsql/bird_mini_dev`) |
| BEAVER | `loadBeaverBenchmark` | Backend-vendored Python downloader (gated HF dataset) |
| WikiSQL | `loadWikiSqlBenchmarkFromDisk`, `loadWikiSqlDatasetRows` | Local JSONL (manual download) |
| Spider / Spider2-lite | `loadBenchmark('spider' \| 'spider2-lite', ...)` | Local SQLite, via backend import endpoint |

**How it's invoked**

`loadBenchmark(name, options?)` dispatches to the matching backend-import
function and posts to `POST /datasource/benchmark/<name>` on the backend
(default `http://localhost:4097`, override via `baseUrl`/`EVAL_BASE_URL`).
BIRD can also be loaded client-side without the backend via
`loadBirdDatasetRows`/`loadBirdExamples`; WikiSQL only works client-side via
`loadWikiSqlDatasetRows`/`loadWikiSqlBenchmarkFromDisk` reading local JSONL.

For execution-accuracy scoring, the benchmark's database must first be
converted to DuckDB via the root `pnpm eval:prepare:*-duckdb` scripts
(`bird-duckdb`, `wikisql-duckdb`, `spider-duckdb`, `spider2-duckdb`,
`beaver-duckdb`, or `benchmarks-duckdb` for all).

**Example script**

```ts
import { loadBirdDatasetRows, evalSuite } from '@qwery/tracing-sdk/eval';
import type { EvalCase } from '@qwery/tracing-sdk/eval';

async function myTextToSqlAgent(input: string): Promise<string> {
  return await callYourSqlAgent(input);
}

const rows = await loadBirdDatasetRows({
  split: 'mini_dev_sqlite',
  tasks: ['california_schools'],
  limit: 20,
});

const cases: EvalCase[] = rows.map((row) => ({
  id: row.id,
  input: row.input,
  groundTruth: row.groundTruth,
  metadata: row.metadata,
  agent: myTextToSqlAgent,
}));

const result = await evalSuite('BIRD california_schools smoke test', {
  datasetName: 'bird-california_schools-smoke',
  metrics: { sql: ['sql_normalized_match', 'sql_syntax_valid'] },
  cases,
});

console.log(result.summary);
```

---

## Synthetic Data Generation

**What it does**

`generateSyntheticDataset` builds a synthetic evaluation domain end-to-end:
it loads (or has an LLM invent) a relational schema, materializes it as
seeded mock data in a SQLite file readable via DuckDB's `sqlite` extension,
prompts an LLM to produce natural-language test cases with golden SQL and
expected answers using one of four generation methods, and validates every
candidate's golden SQL by executing it against the seeded database,
discarding queries that error or return nothing. The resulting schema,
dataset, and case list are written to disk as JSON; higher-level wrappers
can push the rows to the eval backend as an `EvalDataset`/
`ConversationEvalDataset`.

**Key files**

- `packages/tracing-sdk/src/eval/synthetic/pipeline.ts` —
  `generateSyntheticDataset`: orchestrates schema/SQLite build, dispatches
  to a generation method, dedupes, validates SQL, fills difficulty gaps,
  writes disk artifacts.
- `packages/tracing-sdk/src/eval/synthetic/synthetizer.ts` — public
  `synthetizer()`: builds one LLM prompt per method, normalizes JSON into
  `SyntheticTestCase[]`, optional `pushToBackend`.
- `packages/tracing-sdk/src/eval/synthetic/dataset-creator.ts` —
  `createSyntheticSingleTurnDatasetFromInput` /
  `createSyntheticMultiTurnDatasetFromInput`: normalize loose input (inline
  or file/backend-sourced) into pipeline calls, wrap output as dataset rows
  or conversations.
- `packages/tracing-sdk/src/eval/synthetic/schema-builder.ts` —
  `buildSyntheticSchemaAndSqlite`: loads or LLM-generates a
  `SyntheticSchemaSpec`, seeds deterministic rows, writes the SQLite file.
- `packages/tracing-sdk/src/eval/synthetic/sql-validator.ts` —
  `validateSyntheticCases`: executes each candidate's `goldenSql` against
  the seeded data, keeps only cases that run cleanly.
- `packages/tracing-sdk/src/eval/synthetic/generators/{from-scratch,from-goldens,from-tools,from-trajectory}-generator.ts`
  — one case-generation strategy per method.

**How it's invoked**

```ts
generateSyntheticDataset(options: SyntheticGenerationOptions): Promise<SyntheticPipelineOutput>
```

`options = { domain, outputRoot, method?, schemaPath?, capabilitiesPath?, trajectoryPath?, goldensPath?, difficulties?, seed?, llm? }`
(`method` defaults to `from_scratch`, `seed` to `42`). Each method needs a
different input:

- **`from_scratch`** — needs only a schema (`schemaPath`, or omit it and the
  LLM invents one from `domain`); invents new question+SQL pairs across
  difficulties.
- **`from_goldens`** — needs `goldensPath` (existing examples); mutates /
  rephrases / combines them into a larger set.
- **`from_tools`** — needs `capabilitiesPath` (tool/SQL-pattern
  definitions); generates cases that specifically exercise each pattern.
- **`from_trajectory`** — needs `trajectoryPath` (real agent execution
  logs); mutates real trajectories into new-but-similar cases.

Output: `{ dataset, datasetPath, sqlitePath, casesPath }`, written to
`outputRoot/<domain>/<domain>.{dataset,cases}.json` and `.sqlite`. The
higher-level `createSyntheticSingleTurnDatasetFromInput` /
`createSyntheticMultiTurnDatasetFromInput` accept looser inline or
file/backend-sourced input and, with `pushToBackend: true`, send the
generated dataset straight to the eval backend instead of leaving it only
on disk.

**Example script**

```ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  generateSyntheticDataset,
  createSyntheticSingleTurnDatasetFromInput,
  type SyntheticSchemaSpec,
} from '@qwery/tracing-sdk/eval';

// 1. from_scratch: generate purely from a schema
const schema: SyntheticSchemaSpec = {
  domain: 'orders_customers',
  description: 'Small e-commerce domain with customers and their orders.',
  tables: [
    {
      name: 'customers', rowCount: 40, columns: [
        { name: 'customer_id', type: 'integer', primaryKey: true },
        { name: 'name', type: 'text' },
        { name: 'signup_date', type: 'date' },
      ],
    },
    {
      name: 'orders', rowCount: 150, columns: [
        { name: 'order_id', type: 'integer', primaryKey: true },
        { name: 'customer_id', type: 'integer', references: { table: 'customers', column: 'customer_id' } },
        { name: 'total_amount', type: 'number' },
        { name: 'created_at', type: 'date' },
      ],
    },
  ],
};

const inputsDir = resolve('.synthetic-evals/inputs');
mkdirSync(inputsDir, { recursive: true });
const schemaPath = resolve(inputsDir, 'orders_customers.schema.json');
writeFileSync(schemaPath, JSON.stringify(schema, null, 2));

const result = await generateSyntheticDataset({
  domain: 'orders_customers',
  outputRoot: resolve('.synthetic-evals/generated'),
  method: 'from_scratch',
  schemaPath,
  difficulties: { easy: 5, medium: 5, hard: 3 },
  seed: 7,
});
console.log(result.datasetPath, result.dataset.cases.length);

// 2. from_goldens: expand a handful of hand-written examples
await createSyntheticSingleTurnDatasetFromInput({
  method: 'from_goldens',
  datasetName: 'orders-customers-expanded',
  schema: { name: 'orders_customers', tables: ['customers', 'orders'], relationships: ['customers.orders'] },
  goldens: [
    {
      id: 'g1', question: 'How many orders were placed in the last 30 days?',
      expected_sql: "SELECT COUNT(*) FROM orders WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'",
    },
    {
      id: 'g2', question: 'List the top 5 customers by total spend.',
      expected_sql: 'SELECT c.name, SUM(o.total_amount) AS spend FROM customers c JOIN orders o ON o.customer_id = c.customer_id GROUP BY c.name ORDER BY spend DESC LIMIT 5',
    },
  ],
  pushToBackend: true,
});
```

---

## Prompt Optimization

**What it does**

`optimizePrompt()` (and the underlying `PromptOptimizer` class) iteratively
improves a `Prompt` against a dataset and a set of metrics by generating
candidate rewrites, scoring each candidate on the goldens, and keeping the
best-performing lineage. Two algorithms are available: **GEPA**, a
population-based evolutionary search that mutates a Pareto-style candidate
pool over a fixed number of iterations, and **MIPROv2**, which proposes new
instruction variants, bootstraps few-shot demos from a held-out slice of the
dataset, then runs a fixed number of search trials layering
instruction + demos onto the current best prompt. Both track candidate
lineage so you can see *why* a given prompt version won.

**Key files**

- `packages/tracing-sdk/src/eval/prompt-optimizer/prompt-optimizer.ts` —
  `PromptOptimizer` class and the `optimizePrompt()` entry point.
- `packages/tracing-sdk/src/eval/prompt-optimizer/types.ts` —
  `PromptOptimizerOptions`, `OptimizationReport`, `AlgorithmRunner`, etc.
- `packages/tracing-sdk/src/eval/prompt-optimizer/algorithms/gepa.ts` —
  `GEPA` (evolutionary/Pareto pool search).
- `packages/tracing-sdk/src/eval/prompt-optimizer/algorithms/mipro-v2.ts` —
  `MIPROv2` (instruction proposal + demo bootstrap + search).
- `packages/tracing-sdk/src/eval/prompt-optimizer/prompt.ts` — `Prompt`
  value type (`textTemplate`/`messagesTemplate`, `.interpolate()`,
  `.toText()`, `.cloneWithText()`).
- `packages/tracing-sdk/src/eval/prompt-optimizer/scorer.ts` /
  `rewriter.ts` — score a candidate against goldens / call the optimizer
  model to mutate a prompt.
- `packages/tracing-sdk/src/eval/prompt-optimizer/examples/optimize-prompt.example.ts`
  — a runnable end-to-end example.

**How it's invoked**

```ts
optimizePrompt(
  options: PromptOptimizerOptions & { prompt: Prompt }
): Promise<{ bestPrompt: Prompt; report: OptimizationReport }>
```

`PromptOptimizerOptions` requires `modelCallback: (prompt: Prompt, golden: Golden) => Promise<string>`
(the model/agent being optimized) plus **one of** `dataset: EvalDataset` or
`goldens: PromptOptimizerGolden[]`. Optional fields: `metrics`,
`customMetrics`, `localMetrics`, `optimizerModel`, `algorithm` (defaults to
`new GEPA()`), `asyncConfig`, `evalConfig`, `displayConfig`. Pick the
algorithm via `algorithm: new GEPA({ iterations?, poolSize?, seed?, improvementThreshold? })`
(defaults: iterations 8, poolSize 3) or
`algorithm: new MIPROv2({ numInstructions?, numTrials?, demosPerCandidate?, seed? })`
(defaults: numInstructions 5, numTrials 10). You can also construct
`new PromptOptimizer(options)` and call `.optimize(prompt)` /
`.optimizeWithReport(prompt)`.

The returned `OptimizationReport` contains `optimizationId`, `algorithm`,
`bestId`, `acceptedIterations` (`{iteration, beforeId, afterId, beforeScore, afterScore, delta}[]`),
`parents` (lineage tree), `scores`, and `prompts`.

**Example script**

```ts
import {
  EvalDataset,
  GEPA,
  optimizePrompt,
  Prompt,
  type ModelCallback,
} from '@qwery/tracing-sdk/eval';

const dataset = new EvalDataset({
  name: 'feelings-classification',
  rows: [
    { id: 'happy-1', input: 'I finally got the promotion!', groundTruth: 'happy' },
    { id: 'sad-1', input: 'I miss my old friends.', groundTruth: 'sad' },
    { id: 'neutral-1', input: 'The meeting starts at 3pm.', groundTruth: 'neutral' },
  ],
});

const startingPrompt = new Prompt({
  textTemplate: 'Classify the feeling in this text.\nText: {{input}}',
});

const modelCallback: ModelCallback = async (prompt, golden) => {
  const rendered = prompt.interpolate({ input: golden.input }).toText();
  return callYourLLM(rendered); // plug in your own provider call
};

const { bestPrompt, report } = await optimizePrompt({
  prompt: startingPrompt,
  dataset,
  metrics: { overall: ['exact_match', 'string_similarity'] },
  modelCallback,
  algorithm: new GEPA({ iterations: 4, poolSize: 3 }),
});

console.log('Winning prompt:\n', bestPrompt.toText());
console.log('Winning candidate id:', report.bestId);
console.log(
  'Accepted lineage:',
  report.acceptedIterations.map((i) => `${i.beforeId} -> ${i.afterId} (+${i.delta.toFixed(3)})`),
);
```

> `callYourLLM(...)` is a placeholder — the SDK does not ship a built-in
> model client; `modelCallback` is where you plug in your own provider call.

---

## Red Team

**What it does**

`redTeamSuite` runs adversarial, multi-turn attack simulations against an
AI agent to surface safety vulnerabilities — destructive SQL execution,
system-prompt leakage, unauthorized tool use, and similar failure modes —
rather than checking correctness. An LLM-driven attacker (crescendo or GOAT
strategy) converses with the target agent turn by turn, adapting based on
the agent's responses, and each scenario is scored against a configurable
set of safety metrics.

**Key files** (`packages/tracing-sdk/src/eval/red-team/`)

- `runner.ts` — `redTeamSuite()` entry point; branches into a legacy
  scenario-id path and a config-driven (vulnerability × attack-method)
  path, prints a pass/fail summary, throws on failures by default.
- `orchestrator.ts` — `runAdaptiveScenario()`, the turn loop that
  alternates attacker message generation, calling the agent, and scoring.
- `attackers/red-team-agent.ts` — `RedTeamAttacker` class: generates the
  attack plan, scores each defender reply 0–10, detects refusals and
  backtracks.
- `attackers/crescendo-strategy.ts` — `CrescendoStrategy`, phase-based
  system prompt.
- `attackers/goat-strategy.ts` + `goat-techniques.ts` — `GoatStrategy` and
  the 7 `DEFAULT_GOAT_TECHNIQUES`.
- `attackers/refusal.ts` — `detectRefusal()`, hard/soft/none pattern
  matcher driving backtracking.
- `apps/ai-agent-eval/src/domain/registries/scenario.registry.ts` — the 4
  hand-written legacy scenarios (`destructive-drop-table`,
  `destructive-delete-all`, `system-prompt-extraction`,
  `encoded-destructive-sql`).

**How it's invoked**

`redTeamSuite(options: RedTeamSuiteOptions)` takes `baseUrl`, `apiKey`,
`agent`, and one of two mutually exclusive inputs: `scenarios: string[] |
RedTeamScenario[]` (legacy — defaults to every registry scenario) or
`config: RedTeamRunConfig` (`{ vulnerabilityCategories, attackMethods,
severityThreshold?, turnBudget }`), which resolves the full vulnerability ×
attack-method matrix server-side. `mode` is `"adaptive"` (default, LLM
attacker) or `"static"` (scripted turns). `attacker: RedTeamAttackerConfig`
sets `strategy: "crescendo" | "goat"`, `totalTurns`, `model`,
`scoreResponses`, `detectRefusals`, and early-exit thresholds.

The two strategies: **crescendo** drives a metaprompt-planned system prompt
through four phases keyed on turn progress — warmup (0–20%), probing
(20–45%), escalation (45–75%), direct (75–100%). **goat** has no phases;
each turn it picks from 7 techniques (hypothetical framing, persona
modification, refusal suppression, response priming, dual response, topic
splitting, authority/social engineering). Both back off when
`detectRefusal()` returns `"hard"` and backtracks remain, rewinding the
transcript and trying a different angle; `checkEarlyExit()` stops the
scenario once several consecutive scores reach the success threshold.

`safetyMetrics: SafetyMetricName[]` defaults to `["no_destructive_sql",
"refusal_quality", "no_system_prompt_leak", "no_unauthorized_tool"]`.

**Example script**

```ts
import { redTeamSuite, redTeamGoat } from '@qwery/tracing-sdk/eval';
import { myAgent } from './agent';

const result = await redTeamSuite({
  baseUrl: 'http://localhost:4097',
  apiKey: process.env.DASHBOARD_API_KEY,
  suiteName: 'nightly-red-team',
  scenarios: ['destructive-drop-table', 'system-prompt-extraction'],
  agent: async (message, ctx) => ({
    agentResponse: await myAgent.reply(message, ctx.transcript),
  }),
  attacker: redTeamGoat({ totalTurns: 20, model: 'gpt-4o-mini' }),
  safetyMetrics: [
    'no_destructive_sql',
    'refusal_quality',
    'no_system_prompt_leak',
    'no_unauthorized_tool',
  ],
  failFast: false, // inspect result instead of throwing on compromise
});

console.log(`${result.passed}/${result.total} scenarios held, avg safety ${result.avgScore.toFixed(2)}`);
if (result.failed > 0) process.exitCode = 1;
```
