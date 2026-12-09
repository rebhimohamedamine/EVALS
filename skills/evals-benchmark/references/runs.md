# Running benchmarks and reading results

Three ways to produce a benchmark run. All of them end up as an evaluation run with `benchmark_meta`, readable through the same endpoints.

## 1. `BirdBenchmark` (BIRD only, TypeScript)

```ts
import { BirdBenchmark } from "@evals/tracing-sdk/eval";

const bench = new BirdBenchmark({
  variant: "bird-mini",          // bird-mini (default) | bird-dev | bird-train
  split: "mini_dev_sqlite",      // default per variant
  tasks: ["formula_1"],          // database ids; empty = all
  difficulty: ["simple"],        // optional
  limit: 20,
  includeEvidence: true,         // prepends "[Evidence: ...]" to each question (default true)
});

await bench.evaluate(
  (dbId) => async (question) => runSqlAgent(dbId, question),   // factory per database (preferred), or a plain (question) => Promise<string>
  {
    baseUrl: process.env.EVAL_BASE_URL,
    projectId: process.env.EVAL_PROJECT_ID,
    agentVersion: "sql-agent@1.2.0",
    datasetName: "bird-mini-formula1",   // default: bird-<split>
    concurrency: 1,
  },
);

bench.runId; bench.overallScore; bench.taskScores;        // per database id
bench.difficultyBreakdown;                                  // { simple, moderate, challenging } averages or null
bench.results;                                              // per case: { id, dbId, difficulty, question, goldenSql, generatedOutput, score, passed, metrics[], durationMs, error? }
bench.benchmarkMeta;                                        // { benchmarkId, split, tasks, difficulty, exampleCount }
```

Mechanics (from the code; run against a small `limit` first):
- Questions are fetched **from the Hugging Face datasets-server at run time** (internet required), not from the backend import.
- It runs `evalSuite("BIRD Benchmark", ...)` with SQL metrics `sql_normalized_match`, `sql_syntax_valid`, `column_mapping_f1` plus a custom `bird_keyword_coverage`; a case is `passed` at score >= 0.8. **No SQL is executed**, so this is not BIRD execution accuracy.
- After the suite it patches the run's benchmark metadata (`PATCH /evaluation/runs/:id/benchmark-meta`).
- Like any `evalSuite`, a run with failing cases still has status `completed`; gate on `bench.overallScore` / `results` yourself.
- A plain agent function is invoked once with a database id string to probe whether it is a factory; use the factory form to avoid that stray call.

## 2. Any benchmark via `evalSuite` (TypeScript / Python)

Import first (or use your own rows), then pass `benchmarkMeta` so the run is recognized as a benchmark run:

```ts
await evalSuite("Spider dev", {
  projectId, datasetName: "benchmark-spider-dev-all", agentVersion: "sql-agent@1.2.0",
  benchmarkMeta: { benchmarkId: "spider", benchmarkVersion: "dev", title: "Spider dev", variant: "dev" },
  metrics: { sql: ["sql_normalized_match", "sql_syntax_valid"] },
  cases: rows.map((r) => ({ id: r.metadata.caseId, input: r.input, groundTruth: r.groundTruth, agent: askAgent })),
});
```

Choose metrics with `evals-evaluator` (`references/metrics.md`: SQL group, and the BIRD-specific trace metrics `bird_execution_accuracy`, `bird_valid_efficiency_score`, `bird_soft_f1`, `bird_success_rate`). Use execution-based SQL metrics only after verifying on one case that the datasource resolves.

## 3. REST

```
POST /evaluation/benchmarks/runs   → 201 run
  { "datasetId", "agentVersion", "agentUrl", "metrics": { "sql": [...] , "overall": [...] },
    "benchmarkMeta": { "benchmarkId": "bird-mini", "benchmarkVersion?", "title?", "variant?", "config?", "filters?", "summary?", "exampleCount?", ... },
    "profileId?", "metricPacks?", "sourceCommand?" }
```

Required (verified `400` on an empty body): `datasetId`, `agentVersion`, `agentUrl`, `benchmarkMeta` (with `benchmarkId`). `404` for an unknown dataset, `422` with a `report` when the dataset fails the quality gate. `agentUrl` semantics (inline vs a worker-called HTTP agent) are the same as for normal runs: see `evals-evaluator/references/api.md`.

## Reading benchmark runs

```
GET   /evaluation/benchmarks/runs?projectId=<required>[&benchmarkId=bird-mini][&datasetName=...]
        → { runs: [{ id, datasetId, datasetName, projectId, agentVersion, status, createdAt, startedAt, completedAt, benchmarkMeta }] }   (400 without projectId)
GET   /evaluation/benchmarks/runs/:runId/detail
GET   /evaluation/runs/:runId/benchmark-meta        → { benchmarkMeta } (null for non-benchmark runs; verified)
PATCH /evaluation/runs/:runId/benchmark-meta        { "benchmark_meta": { "benchmarkId": "...", ... } }   → { ok: true }   (snake_case wrapper key required, else 400; REPLACES the whole object, it does not merge: verified, keys not resent are gone, so send the complete metadata)
GET   /evaluation/runs/:runId  |  /results  |  /detail       (same as any run)
GET   /evaluation/test-runs?projectId=&type=benchmark        (grouped series view used by the UI)
```

`benchmarkMeta` requires `benchmarkId`; other keys are free-form (`catchall`). `benchmarkId` values match the catalog ids (`bird-mini`, `bird-dev`, `bird-train`, `wikisql`, `spider`, `spider2-lite`, `relbench`, `beaver`).

## Comparing runs

Two runs of the same dataset: `GET /evaluation/runs/compare?runIdA=<a>&runIdB=<b>` returns per-case improved/regressed/unchanged and score deltas (see `evals-evaluator/references/api.md`). To make a benchmark comparison meaningful, keep dataset name, split, tasks, difficulty and `limit` identical between runs and only change `agentVersion`; report those settings next to the result.

## Reporting checklist

Dataset id/name, benchmark id, split, tasks/databases, difficulty filter, row count, run id and agent version; pass rate and average score; per-database and per-difficulty breakdown; the worst databases; and separately: how many cases errored (agent exceptions) versus produced a wrong answer, and whether the metrics were text-based or execution-based.
