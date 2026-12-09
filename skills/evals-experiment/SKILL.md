---
name: evals-experiment
description: Define, run, inspect, and interpret evals repository experiments that compare two git refs (before/after) on a dataset with a primary metric and guardrails. Use when the user asks to compare a branch or commit against another, run repository experiments, check whether a change improved quality, inspect experiment runs, read guardrail results, or decide whether a change is safe to ship. For comparing two ordinary eval runs of the same dataset, use evals-evaluator instead.
---

# Evals Experiment

A **repository experiment** runs the same dataset against an agent at two git refs and compares them. It is the heavy, git-based tool. For "did run B beat run A on this dataset?" use `GET /evaluation/runs/compare` (see `evals-evaluator`).

## How it works (read this before promising anything)

1. The backend has **one registered repository**, `qwery-core`, located by `QWERY_CORE_REPO_PATH` or `EVALS_AGENT_REPO_PATH`, else auto-discovered in nearby directories. `GET /repositories` shows what is registered (`[]` means none; set the env var on the **backend** and restart it).
2. Experiments are `*.experiment.ts` files in that repo (`evals/experiments/` or `packages/agent-factory-sdk/evals-regression/experiments/`), each default-exporting `experiment.gitCompare({...})`. The backend imports them with `bun` to read the definition.
3. A run resolves both refs, creates **detached git worktrees** (`<repo>/.eval-worktrees/`), runs the experiment's `prepare` command (e.g. `pnpm install --frozen-lockfile`), starts the agent's server per ref, runs the **adapter** command against a snapshot of the dataset, and compares the results. The manifest records `trustedLocalExecution: true`: it executes the target repo's own commands on the machine running the backend.
4. Runs execute **in the backend process** and can take an hour or more, with real LLM calls.

## Safety: never start a run unasked

Starting a run installs dependencies, launches servers, calls paid models and writes worktrees. **Only start one when the user explicitly asks, after confirming**: repository, experiment id, the two refs (resolved commit shas), model, expected duration/cost. Never use `--force` git operations or edit the user's branches yourself; the backend handles worktrees and cleans them up (unless `keepWorktrees` is set). Reading is always safe.

## Workflow

1. **Inspect (read-only):** `python skills/evals-experiment/scripts/inspect_experiments.py` lists repositories, experiments and recent runs; `--run <id>` prints the verdict, guardrails, metric deltas and changed cases. Details in `references/api.md`.
2. **Check readiness:** repository registered; experiment listed; its `runtime` **and** `adapter` are defined (a run without them fails right after starting with "requires runtime and adapter configuration"); the dataset exists (`GET /evaluation/datasets`); both refs exist (`git rev-parse <ref>` in the repo; an unknown ref makes the start call fail with 500 and creates nothing).
3. **Start (only if asked):** `POST /repositories/:repositoryId/experiments/:experimentId/runs` (or `bun run <file>.experiment.ts` with `EVAL_API_KEY` set). Returns 202 with the run; poll `GET /repositories/experiment-runs/:runId`.
4. **Interpret** (below). Report the verdict, not just the deltas.

## Interpreting a finished run

- **`comparison.valid` / `winner`:** `winner` is a verdict like `inconclusive`, and `valid: false` means the primary metric could not be compared. Do not declare a winner unless it says so.
- **Real example:** run `068621d6` improved `avgScore` 0.425 → 0.925, `successRate` 0.4 → 0.85, 12 cases improved vs 2 regressed, latency -13.6%, yet `winner: "inconclusive"`, `valid: false`: the primary metric `totalTokens` had no baseline value ("Token usage sources differ between variants"). Report that as "quality improved a lot but the token comparison is unusable", not as a win or a regression.
- **Guardrails** are checked per metric against a limit: `maxDrop` (higher-is-better metrics; `threshold` is negative), `maxIncrease` (absolute) or `maxIncreasePct` (percent) for lower-is-better ones (tokens, latency, cost). A guardrail can **fail because a value is missing** (`reason: "missing metric value"`), which is a data problem, not a regression; say which it is.
- **Operational signals:** latency, tokens, cost, failed cases. Lower is better for `totalTokens`, `promptTokens`, `completionTokens`, `latencyMs*`, `costUsd`.
- **Sample size:** look at `summary` counts (improved/regressed/unchanged/missing) and `execution.repetitions`; 20 cases with 1 repetition is weak evidence, and LLM-scored cases are noisy.
- Use `caseComparisons` to name the concrete regressed cases.

## Pitfalls

- **Metric names are camelCase in results** (`avgScore`, `successRate`, `latencyMsAvg`, `totalTokens`). Guardrails/metrics written as `avg_score`, `success_rate`, `latency_ms` (as in older docs) may not match the adapter's summary keys and show up as missing values. Use the same names the adapter reports, and set guardrails explicitly rather than relying on defaults.
- **Orphaned runs:** run state lives in the backend process. If the backend restarted mid-run, the run stays `running` forever (the example data has two such runs from June). The helper warns about runs older than 3 hours; tell the user, do not wait on them.
- **Errors are 500s:** unknown experiment and invalid refs return 500 (not 404/400) from the start endpoint.
- **Auth:** all `/repositories/*` routes require `EVAL_API_KEY`. The TS/Python `bun run *.experiment.ts` runner now sends it and fails fast if it is unset; older copies of the SDK sent no header and got 401.

## Common requests

- "Compare this branch/commit against main."
- "Did the Mustache-template change reduce tokens without hurting quality?"
- "Show experiment run results / why is this run inconclusive?"
- "Is this run stuck?"
- "Write an experiment for prompt change X" (see `references/git-compare.md`).
