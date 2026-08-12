# Git Compare Experiments

Use `experiment.gitCompare` from `@evals/tracing-sdk/eval`.

```ts
import { experiment } from "@evals/tracing-sdk/eval";

export default experiment.gitCompare({
  id: "prompt-routing-change",
  name: "Prompt Routing Change",
  dataset: "agent-regression",
  before: {
    ref: "main",
    label: "Main",
  },
  after: {
    ref: "feature/prompt-routing",
    label: "Prompt routing",
  },
  optimize: "avg_score",
  metrics: ["avg_score", "success_rate", "latency_ms", "total_tokens"],
  guardrails: {
    success_rate: { maxDrop: 0.02 },
    latency_ms: { maxIncrease: 0.15 },
  },
  slices: ["difficulty", "datasource"],
});
```

Useful env vars:

- `EVAL_BASE_URL`
- `EXPERIMENT_REPOSITORY_ID`
- `EVAL_MODEL`
- `EXPERIMENT_KEEP_WORKTREES`
- `EXPERIMENT_WAIT_TIMEOUT_MS`
- `EXPERIMENT_POLL_INTERVAL_MS`

Interpret lower-is-better metrics accordingly: latency, tokens, and cost should decrease.

