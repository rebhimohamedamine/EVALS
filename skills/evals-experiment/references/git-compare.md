# Defining a git-compare experiment

Experiments live in the **target repository** (the one registered on the backend, see `SKILL.md`) as `*.experiment.ts` files under `evals/experiments/` (or `packages/agent-factory-sdk/evals-regression/experiments/`). The file default-exports the result of `experiment.gitCompare(...)` from `@evals/tracing-sdk/eval`. The backend imports it with `bun` and reads the JSON of that default export, so keep the export side-effect free.

## Definition

Mirrors the working example in the target repo (`evals/experiments/mustache-token-template.experiment.ts`, dataset `qwery-core-chart-generation`). Import the SDK by whatever name **that repository** uses: this monorepo's package is `@evals/tracing-sdk`, but qwery-core's own copy (and the existing example file) still imports `@qwery/tracing-sdk/eval`. Don't rename an existing import unless you also change how the repo consumes the SDK.

```ts
import { experiment } from "@evals/tracing-sdk/eval";

export default experiment.gitCompare({
  id: "mustache-token-template",
  name: "Mustache Token Template Token Usage",
  repositoryId: "qwery-core",
  dataset: { name: "qwery-core-chart-generation", snapshot: true }, // or just the dataset name (snapshot defaults to true)
  model: "ollama-cloud/minimax-m2.5",
  before: { ref: "f74492602844f91b733521935046a93bc0b683dc", label: "Before Mustache templates" },
  after:  { ref: "3008db62947cb30962fba54c7313d865505ac037", label: "After Mustache templates" },
  metricConfig: { primary: "totalTokens", optimize: "lower", secondary: ["avgScore", "successRate", "latencyMsAvg"] },
  metrics: ["totalTokens", "promptTokens", "completionTokens", "avgScore", "successRate", "latencyMsAvg"],
  guardrails: {
    avgScore:     { maxDrop: 0.01 },
    successRate:  { maxDrop: 0.02 },
    totalTokens:  { maxIncrease: 0 },
    latencyMsAvg: { maxIncreasePct: 15 },
  },
  runtime: {                      // REQUIRED for a run to execute (together with `adapter`)
    isolation: "process",
    prepare: { command: "pnpm install --frozen-lockfile", timeoutMs: 600_000 },
    server: { command: "pnpm --filter server start", healthUrl: "/health", portEnv: "PORT", readyTimeoutMs: 120_000, timeoutMs: 7_200_000 },
  },
  adapter: { id: "qwery-chat-stream-v1", parserVersion: "1", command: "bun run evals/experiments/mustache-token-template.experiment.ts", timeoutMs: 1_800_000 },
  execution: { repetitions: 1, caseConcurrency: 1 },
  slices: ["caseType", "difficulty", "chartType"],
});
```

Rules enforced when the file is evaluated (each throws): `dataset` is required; `before`+`after` or `variants: { baseline, candidate }` are required; `optimize` (a metric name) or `metricConfig` is required.

- **Refs:** any git ref or sha resolvable in the repo (`git rev-parse`); prefer full shas so results are reproducible. Variant ids are `before` / `after`.
- **Metric direction** is inferred: names in `totalTokens, promptTokens, completionTokens, latencyMs, latencyMsAvg, costUsd, cost` (and their snake_case forms) are lower-is-better, everything else higher-is-better. With `optimize: "<metric>"` the direction follows that rule; with `metricConfig` you set `optimize: "higher" | "lower"`.
- **Metric names must match the adapter's result summary keys** (`avgScore`, `successRate`, `latencyMsAvg`, `totalTokens`, `promptTokens`, `completionTokens`, `costUsd`). snake_case names such as `avg_score` do not match those keys.
- **`guardrails` vs `guardrailConfig`:** the definition carries both a normalized `guardrails` list and the raw `guardrailConfig` you passed. The example file sets `definition.guardrails = []` after building it, which leaves the run relying on `guardrailConfig` alone (its stored run has `guardrails: []` yet all four guardrails were evaluated). Prefer plain `guardrails: {...}` input and don't post-edit the definition.
- **Guardrails:** `{ metric: { maxDrop } }` for higher-is-better; `{ maxIncrease }` (absolute) or `{ maxIncreasePct }` (percent) for lower-is-better. Omit `guardrails` and the defaults are `avg_score` 0.01 and `success_rate` 0.02 (snake_case, so set them explicitly).
- **Legacy inputs** still accepted: top-level `prepare` / `server` / `eval` (mapped to `runtime` / `adapter`), `suite` (alias of `dataset`).
- **Suites (optional):** `defineSuiteRegistry({...})` in `packages/agent-factory-sdk/evals-regression/suites.registry.ts` feeds `GET /repositories/:id/suites` (empty when the file is absent).

## Adapter contract (what your `adapter.command` must do)

The backend runs the command once per variant (times `repetitions`) inside that variant's worktree, with the environment below, and reads the result file.

Environment provided: `EXPERIMENT_ID`, `EXPERIMENT_RUN_ID`, `EXPERIMENT_VARIANT_ID`, `EXPERIMENT_GIT_REF`, `EXPERIMENT_GIT_SHA`, `EXPERIMENT_WORKTREE_PATH`, `EXPERIMENT_DATASET` / `EXPERIMENT_DATASET_NAME`, `EXPERIMENT_DATASET_SNAPSHOT` (path to the dataset snapshot JSON, rows under `rows`), `EXPERIMENT_CASE_CONCURRENCY`, `AGENT_BASE_URL` (the started server for that ref), `PORT` (plus `runtime.server.portEnv`), `EVAL_MODEL`, `RESULT_PATH` (where to write the result), `RAW_RESULT_DIR`, and the backend's own environment.

- **Probe:** with `EXPERIMENT_PROBE_ONLY=1` the command must only check the server is compatible and exit 0 (otherwise the run fails with `adapter_incompatible`).
- **Result file** written to `RESULT_PATH`:

```json
{
  "summary": { "total": 20, "passed": 17, "failed": 3, "successRate": 0.85, "avgScore": 0.925,
               "latencyMsAvg": 74174, "promptTokens": 1264767, "completionTokens": 42917, "totalTokens": 1307684, "costUsd": 0 },
  "cases": [ { "id": "…", "input": "…", "expected": "…", "output": "…", "score": 1, "passed": true, "latencyMs": 1234,
               "tokens": { "prompt": 100, "completion": 20, "total": 120, "source": "provider|estimated|missing" },
               "costUsd": 0, "metadata": { "caseType": "…", "difficulty": "…" }, "error": "optional" } ]
}
```

- Report token usage for **both** refs. If one ref's adapter reports `null`/`missing` tokens the primary token comparison is `inconclusive` and its guardrail fails with "missing metric value" (this happened in the existing example run).
- `metadata` keys are what `slices` group by.
- A non-zero exit code fails the run: `adapter_execution_failed: repetition N exited with code C`.
- The same file usually contains the adapter: when `RESULT_PATH` is set it runs the cases instead of starting a run. Guard it so importing the file (definition read) has no side effects.

## Running from the command line (starts a real run: confirm with the user first)

`bun run <file>.experiment.ts` from a shell (no `RESULT_PATH`) POSTs the run to the backend and polls it until it finishes, then prints `{ id, status, datasetName, conclusion, valid, summary, operational, diagnostics }`. Environment: `EVAL_API_KEY` (**required**; the runner fails immediately without it), `EVAL_BASE_URL` (default `http://localhost:4097`), `EXPERIMENT_REPOSITORY_ID` (default `qwery-core`), `EVAL_MODEL` (default `ollama-cloud/minimax-m2.5`), `EXPERIMENT_KEEP_WORKTREES=1`, `EXPERIMENT_WAIT_TIMEOUT_MS` (default 1 hour), `EXPERIMENT_POLL_INTERVAL_MS` (default 10 s). It stops polling at `completed`, `failed` or `cancelled`.

The Python SDK has the same runner (`evals.eval.experiment`), also authenticated with `EVAL_API_KEY`.

## Checking a new experiment without running it

After saving the file in the target repo: `GET /repositories/<repoId>/experiments` should list it and `GET .../experiments/<id>` should show the parsed definition (refs, `runtime`, `adapter`, guardrails, `primaryMetric`). If it is missing, the backend could not import the file (syntax error, no default export) or the repository path is wrong. Confirm both refs resolve with `git rev-parse` in the repo.
