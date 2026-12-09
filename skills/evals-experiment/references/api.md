# Repository Experiment API

Base `http://localhost:4097`. Every route needs `Authorization: Bearer $EVAL_API_KEY` (`401 {"error":"Authentication required"}` without it). Mounted at `/repositories`.

```
GET  /repositories                                                   → { repositories: [{ id, name, path, experimentsPath, suiteRegistryPath, runner }] }   ([] when none is registered)
GET  /repositories/:repositoryId/experiments                         → { repository, experiments: [{ id, name, datasetName, filePath, primaryMetric, baselineVariantId }] }
GET  /repositories/:repositoryId/experiments/:experimentId           → { repository, experiment, suite, filePath }
GET  /repositories/:repositoryId/suites                              → { repository, suites: [...] }   (from the repo's suites.registry.ts; empty if absent)
POST /repositories/:repositoryId/experiments/:experimentId/runs      → 202 { run }   STARTS A RUN (heavy; see SKILL.md)
GET  /repositories/experiment-runs?repositoryId=&limit=&offset=      → { runs }   (logs omitted)
GET  /repositories/experiment-runs/:runId                            → { run }
```

Unknown repository → `404 {"error":"Repository not found: <id>"}` (only the repository is 404).

## Start a run — `POST .../runs`

```json
{ "before": "<git ref>", "after": "<git ref>", "model": "provider/model", "keepWorktrees": false }
```

All fields optional (each defaults to the experiment's own refs/model). Behavior, verified:
- The experiment is loaded and both refs are resolved with `git rev-parse` **synchronously**; failures return **500** and create no run: `{"error":"Command failed: git rev-parse <ref> ..."}` for a bad ref, `{"error":"Experiment not found: <id>"}` for an unknown experiment. An empty string in a field → `400` (validation).
- On success the run is saved as `queued` and executed in the background inside the backend process; the response is immediate. Missing `runtime`/`adapter` in the experiment makes the run fail later with `Experiment <id> requires runtime and adapter configuration`.
- `keepWorktrees: true` leaves the detached worktrees under `<repo>/.eval-worktrees/` for debugging.

## Run object (important fields)

| Field | Meaning |
|---|---|
| `status` | `queued`, `running`, `completed`, `failed`, `cancelled` |
| `errorMessage` | run-level failure, e.g. `adapter_incompatible: ...`, `adapter_execution_failed: repetition N exited with code C`, `Experiment requires completed variant results` |
| `variants[]` | per ref: `variantId` (`before`/`after`, or `baseline`/`candidate`), `label`, `gitRef`, `gitSha`, `agentVersion` (`<experiment>:<variant>:<sha8>`), `status`, `worktreePath`, `serverUrl`, `exitCode`, `errorMessage`, `logs` (only on the detail endpoint) |
| `primaryMetric` | `{ name, direction: "lower_is_better" | "higher_is_better" }` |
| `metrics`, `guardrailConfig`, `guardrails` | what was configured |
| `comparison` | `{ valid, winner, conclusion, primaryMetric: {name, baseline, candidate, delta, deltaPct, direction}, metrics: [{ metric, baseline, candidate, delta, deltaPct }], summary: { improved, regressed, unchanged, missing }, guardrails }` (present when finished) |
| `guardrailResults[]` | `{ metric, passed, baselineValue, candidateValue, delta, threshold, reason? }` |
| `caseComparisons[]` | `{ caseId, status: improved|regressed|unchanged|missing, baseline: { id, input, score, output, ... }, candidate: {...} }` |
| `manifest` | `model, adapter, dataset, runtime, variants, execution, harnessSha, environment, schemaVersion, trustedLocalExecution` |
| `datasetSnapshotPath` | JSON snapshot of the dataset rows given to the adapter |

`comparison.winner` values seen: `inconclusive`. Treat any value other than an explicit better-variant verdict as "no winner".

## Reading order for an answer

1. `status` and `errorMessage`; per-variant `status`/`errorMessage`.
2. `comparison.valid`, `winner`, `conclusion`.
3. `primaryMetric` delta, then guardrails (`passed`, and `reason` when missing data).
4. `summary` counts and the worst `regressed` cases from `caseComparisons`.
5. If not finished: age of `createdAt`; over ~3h in `running`/`queued` usually means an orphaned run (backend restarted).
