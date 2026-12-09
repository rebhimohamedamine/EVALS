# evalSuite / evalConversation

Your code runs the agent; the backend stores the dataset, scores the outputs and keeps the run. Import: `@evals/tracing-sdk/eval` (TS) or `evals.eval` (Python).

## TypeScript — single turn

```ts
import { evalSuite } from "@evals/tracing-sdk/eval";

const result = await evalSuite("checkout-agent", {
  baseUrl: process.env.EVAL_BASE_URL,            // default http://localhost:4097
  projectId: process.env.EVAL_PROJECT_ID,        // always set it
  datasetName: "checkout-regression",            // reused if it exists; cases appended by id
  agentVersion: process.env.AGENT_VERSION ?? "dev",
  metrics: {
    overall: ["contains_match"],
    span: ["tool_selection_accuracy"],           // scored from the `trace` evidence below
  },
  caseConcurrency: 2,                            // default from env or 2
  cases: [
    {
      id: "case-1",                              // stable id (dedupe key)
      input: "What is 2 + 2?",
      groundTruth: "4",
      expectedTools: ["calculator"],             // stored with the example (metadata); not used by `tool` metrics
      context: { locale: "en" },                 // optional
      agent: async (input) => runAgent(input),   // returns a string (or a JSON string { answer, toolCalls, usage, generatedSql, ... })
      customMetrics: [{ name: "is_four", fn: (out) => (out.trim() === "4" ? 1 : 0) }],
      // evidence for span/trace/session metrics (object, or (output, input) => object):
      trace: { spans: [{ name: "calc", component: "code", toolName: "calculator", expectedToolName: "calculator" }] },
    },
  ],
});

if (result.summary.failed > 0) process.exit(1);   // evalSuite never sets the exit code itself
```

Returns `{ datasetId, runId, results, summary: { total, passed, failed, avgScore } }`. Each result: `{ id, input, generatedOutput, groundTruth, metrics: [{ name, category, score, passed, detail? }], score, passed, durationMs, error? }`. The run is stored and visible in the UI; `runId` reads back via REST.

Other options: `datasourceId` (stored in example metadata for SQL diagnostics), `benchmarkMeta`, `sourceCommand` (`{ command, workingDirectory?, timeoutMs? }`: lets the backend replay chosen cases via `POST /evaluation/runs/:id/rerun-cases`; omit for one-off runs, which then cannot be rerun and return 422). `EvalCase.session` accepts session evidence for session metrics.

Environment filters: `EVAL_CASE_IDS` (comma separated) restricts a run to those case ids; `EVAL_RUN_ID` targets an existing run (used by rerun); `EVAL_CASE_CONCURRENCY` sets concurrency.

## TypeScript — multi turn

```ts
import { evalConversation } from "@evals/tracing-sdk/eval";

const r = await evalConversation("support-flow", {
  baseUrl, projectId, datasetName: "support-flows", agentVersion: "dev",
  metrics: {
    perTurn: { overall: ["contains_match"] },
    conversation: ["task_completion_rate"],      // LLM-judged names need a judge integration
  },
  cases: [{
    id: "greet",
    turns: [
      { input: "Hi, my name is Sam", groundTruth: "Hello Sam" },
      { input: "What is my name?", groundTruth: "Sam" },
    ],
    agent: async (history, input, state) => reply(history, input),   // string or { output/toolCalls... } turn
    customTurnMetrics: [{ name: "polite", fn: (out, gt, history) => (/hello|hi/i.test(out) ? 1 : 0) }],
    customConversationMetrics: [{ name: "two_turns", fn: (transcript) => (transcript.length >= 4 ? 1 : 0) }],
    initialState: {}, stopWhenGoalReached: false,
  }],
});
// r.summary: { total, passed, failed, avgScore, avgTurns }
// r.results[i]: { id, turns: [{ turnIndex, input, generatedOutput, turnMetrics, turnScore, ... }], conversationMetrics, overallScore, passed }
```

Custom conversation metrics receive the **transcript** (message list), not the turns. They are appended to `conversationMetrics` and do not affect `overallScore`.

## Python

```python
from evals.eval import eval_suite, eval_conversation

result = eval_suite("checkout-agent", {          # camelCase or snake_case option names both work
    "base_url": "http://localhost:4097",
    "project_id": "demo",
    "dataset_name": "checkout-regression",
    "agent_version": "dev",
    "metrics": {"overall": ["contains_match"]},
    "cases": [{
        "id": "case-1", "input": "What is 2+2?", "groundTruth": "4",
        "agent": lambda q: "4",                                   # returns str
        "customMetrics": [{"name": "is_four", "fn": lambda out, gt: 1 if out.strip() == "4" else 0}],
    }],
})
raise SystemExit(1 if result["summary"]["failed"] else 0)
```

`eval_conversation(name, options)` mirrors the TS version. `eval_suite.run` / `evalSuite.run` is the connector-driven runner used by functional evals.

## Reading results back

```
GET /evaluation/runs/:runId            → { id, datasetId, agentVersion, agentUrl: "inline://", metrics, status, errorMessage, createdAt, completedAt }
GET /evaluation/runs/:runId/results    → { results: [{ id, runId, exampleId, agentOutput, metrics: [{ metric, category, score, passed, detail? }], metadata: { caseId, durationMs, ... } }] }
GET /evaluation/runs?projectId=…       → { runs }
GET /evaluation/runs/summaries?projectId=…  → { summaries: [{ runId, agentVersion, status, totalCases, passedCases, failedCases, passRate, avgScore, categoryAvgScores, categoryPassRates, ... }] }
```

Note the field rename: the SDK's results use `name`, the REST results use `metric`. Conversation runs live under `/evaluation/conversations/runs...`.

## Tips

- Keep `datasetName` stable across agent versions so runs are comparable; change `agentVersion` per run.
- Case `id` decides dedupe: reusing an id with a different input/ground truth updates the stored example (see `evals-dataset` upsert rules).
- Run one cheap deterministic metric first to validate the wiring, then add richer ones.
