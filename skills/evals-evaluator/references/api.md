# Evaluation REST API

Base `http://localhost:4097` (or `:3080` behind the Docker nginx). Every request: `Authorization: Bearer $EVAL_API_KEY`, `Content-Type: application/json`. All paths under `/evaluation`. Validation failures return `400` with the field named.

## 1. Stateless observability metrics — `POST /evaluation/compute-observability-metrics`

Score evidence you already have; nothing is stored. `level` selects the shape (discriminated union):

```json
{ "projectId": "demo", "level": "span",    "metrics": ["latency_ms","tool_selection_accuracy"],
  "items": [{ "id": "s1", "spans": [{ "name": "llm", "component": "llm|code|system", "input": "", "output": "", "expectedOutput": "",
              "toolName": "calculator", "toolArguments": {}, "expectedToolName": "calculator", "expectedToolArguments": {},
              "latencyMs": 800, "runtimeMs": 5, "retryCount": 1, "error": "…" }] }] }

{ "projectId": "demo", "level": "trace",   "metrics": ["exact_match","cost_per_trace","time_to_final_answer_ms"],
  "items": [{ "id": "t1", "goldenOutput": "4", "agentOutput": "4", "trace": { "totalLatencyMs": 1200, "costUsd": 0.002, "spans": [], "finalOutput": "", "failureMode": "" } }] }

{ "projectId": "demo", "level": "session", "metrics": ["task_completion_rate"],
  "items": [{ "id": "x1", "session": { "traces": [], "turnCount": 3, "totalCostUsd": 0, "userCorrections": 0, "completed": true } }] }
```

Response: `{ "results": [{ "id", "metrics": [{ "metric", "category", "level", "component", "kind": "score|measurement", "score", "passed", "value?", "unit?", "detail?" }] }] }`. Verified examples: `exception_rate` = errored spans / spans (`0.5` for 1 of 2, passed=false); `latency_ms` = mean across spans (measurement); missing evidence → score 0 with `detail: "No execution evidence supplied"`.

LLM-judged metric names → `409 {"error":"LLM-judged metrics require a configured integration and a confirmed cost estimate.","setupPath":"/dashboard/projects/default/integrations"}`. `GET /evaluation/observability-metrics` requires `projectId` and a valid `level` query (stored results).

## 2. Direct trace evaluation — `POST /evaluation/evaluate-traces`

```json
{ "items": [{ "traceId": "<id>", "goldenOutput": "4" }],
  "metrics": { "overall": ["correctness","reasoning","efficiency","safety","tool_usage"] } }
```

Heuristic, no LLM. `goldenOutput` optional; `metrics.overall` defaults to all five. Response: `{ results: [{ traceId, inputPreview, agentOutput, goldenOutput, metrics: [{ metric, score, passed, detail }], score, passed, error? }], summary: { total, passed, avgScore } }`.

- Traces are loaded with **your API key** (scoped like the native `/traces` API; foreign-key traces are expected to be "not found", not tested). An unknown trace id gives HTTP **200** with `error: "Trace not found"` on that item and `passed: false`.
- Each result is saved: `GET /evaluation/traces/:traceId/eval` → `{ "result": null }` before, the saved result after.
- Item `score` is the mean of its metric scores (verified: 1, 0, 1, 1, 0.91 → 0.78). Item `passed` can be `true` even when an individual metric failed (`reasoning` scored 0 on a trace with no plan steps and the trace still passed), so always read per-metric `passed`, not just the item verdict.

## 3. Runs

Inline runs (from `evalSuite`) have `agentUrl: "inline://"`. Reading:

```
GET /evaluation/runs?projectId=                 → { runs }
GET /evaluation/runs/summaries?projectId=       → { summaries: [{ runId, datasetId, agentVersion, status, totalCases, passedCases, failedCases, passRate, avgScore, categoryAvgScores, categoryPassRates, … }] }
GET /evaluation/runs/:id                        → run (status: pending | running | completed | failed | stopped)
GET /evaluation/runs/:id/results                → { results: [{ id, runId, exampleId, agentOutput, metrics: [{ metric, category, score, passed, detail? }], metadata: { caseId, durationMs, … } }] }
GET /evaluation/runs/:id/detail
GET /evaluation/runs/:id/benchmark-meta
POST /evaluation/runs/:id/stop                  (only from pending/running; terminal runs → 409)
DELETE /evaluation/runs/:id
```

A run is `completed` even when cases failed; count failures from results/summaries.

### Compare two runs

```
GET /evaluation/runs/compare?runIdA=<a>&runIdB=<b>[&metric=<name>]
GET /evaluation/runs/compare?datasetName=…&versionA=<agentVersion>&versionB=<agentVersion>
```

Both runs must be of the same dataset. Response keys: `dataset, versionA, versionB, summary, operational, stats, diagnostics, cases`; `summary` = `{ improved, regressed, unchanged, successRateA, successRateB, avgScoreA, avgScoreB, avgDelta }` (verified: 2 cases, one fixed → `improved: 1, avgDelta: 0.5`). The version labels contain a mojibake separator (`v1 Â· run fdb8cace`); use `runId` for identity. Conversation runs compare at `/evaluation/conversations/runs/compare`.

### Dataset-driven runs against a deployed agent (worker calls your agent)

```
POST /evaluation/runs        { "datasetId", "agentVersion", "agentUrl", "metrics": { "overall": ["exact_match"] }, "profileId?", "metricPacks?", "sourceCommand?" }  → 201 run (status pending)
POST /evaluation/runs/:id/execute [ { "exampleIds": [...] } optional ]   → 202 { jobId, status: "queued", runId }
POST /evaluation/runs/:id/rerun-cases { "exampleIds": [...] }            → 202, or 422 if the run has no sourceCommand and no callable agentUrl
POST /evaluation/runs/:id/resume
```

- `agentUrl` is called by the **worker** with `POST {"message": <input>, "context": <string|omitted>}` and must answer JSON whose `output` (or `message`, or `content`) is the answer. Alternatively `agentUrl` can be the name/id of a saved connector (`GET` connectors via the SDK's `listConnectors`), which has its own URL, method, payload template and `responsePath`. The worker must be able to reach the URL: inside Docker, `localhost` is the container (verified: a host agent on `localhost:5055` was unreachable from the worker container, run ended `failed`, `errorMessage: "Preflight failed: Unable to connect. Is the computer able to access the url?"`).
- `execute` always returns 202. Errors (unreachable agent, dataset quality gate) appear afterwards on the run. Run creation can also fail with `422` plus a `report` when the dataset fails the quality gate.
- `POST /evaluation/runs/preflight` (same body as create) only runs the **dataset quality assessment**; it returned `ok: true` for an unreachable agent and never called the agent.
- Needs the queue worker running (`pnpm worker` / `worker` service).
- `profileId` / `metricPacks` select server-side metric profiles/packs by name (registries exist in the backend; no listing endpoint was found, so ask the user which names exist).

## 4. LLM-judged metrics (`/evaluation/llm-judge`)

Required before any LLM-judged metric can run; the judge calls a paid model.

```
GET    /evaluation/llm-judge/integrations?projectId=          → { integrations: [] }   (empty until configured)
POST   /evaluation/llm-judge/integrations   { projectId, name, provider, config: { model, endpoint?, … }, credentials?: { apiKey }, enabled?, isDefault? }
         provider: openai | anthropic | gemini | vertex | azure_openai | ollama | openai_compatible
POST   /evaluation/llm-judge/integrations/:id/test | /default ; PATCH/DELETE /integrations/:id ; GET /integrations/:id/models
POST   /evaluation/llm-judge/metric-runs/estimate   { projectId, level, metrics, items }   → cost estimate + estimateId  (500 "No enabled LLM judge integration is configured." if none)
POST   /evaluation/llm-judge/metric-runs            { …same body…, estimateId }            → starts the judged run (queued)
GET    /evaluation/llm-judge/metric-runs/:id ; POST /metric-runs/:id/cancel
```

Saving provider credentials requires `EVALS_CREDENTIALS_KEY` on the server (AES-256-GCM). Flow: create integration → `estimate` → **show the user the estimate and get approval** → `metric-runs` with the returned `estimateId`. Never run judged metrics without that approval. Provider keys the user gives you are secrets: don't echo or store them.

## 5. Multi-turn runs

`/evaluation/conversations/runs`, `/runs/summaries`, `/runs/compare`, `/runs/:id`, `/runs/:id/results`, `/runs/:id/detail`, and `POST /evaluation/conversations/runs` (+ inline execution). Prefer `evalConversation` / `eval_conversation`, which drive these for you.
