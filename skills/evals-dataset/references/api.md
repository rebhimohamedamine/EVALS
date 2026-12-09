# Dataset REST API

Base: `http://localhost:4097` (or `:3080` behind the Docker nginx). Every request: `Authorization: Bearer $EVAL_API_KEY`, `Content-Type: application/json`. All routes below are under `/evaluation`. Access is by **project role**: you need access to the dataset's project.

## Single-turn datasets

### Create — `POST /evaluation/datasets` → `201`

```json
{ "projectId": "demo", "name": "my-dataset", "description": "…", "sourceType": "manual", "sourceMetadata": {} }
```

- `name` required. `projectId` is optional in the schema but **effectively required**: omitted → project `default` → `403`.
- `sourceType`: `manual | synthetic | benchmark` only (`trace` → `400`).
- Same name twice → a **second dataset** (201), not a conflict. Check the list first.
- Response: `{ id, projectId, name, description, sourceType, sourceMetadata, currentVersionId, createdAt, updatedAt }`.

### List / fetch

```
GET /evaluation/datasets?projectId=demo[&includeExampleCounts=false]  → { datasets: [{…, exampleCount}] }
GET /evaluation/datasets/:id[?scope=current]                          → { dataset, examples: [...] }
GET /evaluation/datasets/:id/versions                                 → { datasetId, currentVersionId, versions: [{ id, versionNumber, label, exampleCount, createdAt }] }
```

`scope=current` returns only the current version's examples. Without `projectId`, the list covers all projects the caller can access. Unknown id → `404`.

### Upload examples — `POST /evaluation/datasets/:id/examples` → `201 { count, examples }`

```json
{ "examples": [
  { "input": "What is 2+2?", "groundTruth": "4", "metadata": { "caseId": "c1" } },
  { "input": "Capital of France?", "goldenOutput": "Paris",
    "context": { "topic": "geo" }, "helpers": {}, "expectedTools": ["run_sql", { "name": "search", "required": true }],
    "versionId": "<datasetId>:v2", "output": "optional known output" }
] }
```

- Each example: `input` (non-empty) and `groundTruth` **or** `goldenOutput` (non-empty), else `400`. Optional: `versionId`, `output`, `context` (string or object → stored as a JSON string), `helpers`, `expectedTools`, `generatedOutput`, `metadata`.
- `helpers` and `expectedTools` are persisted inside `metadata` as JSON strings (`__v2_helpers`, `__v2_expectedTools`). On backends built before that fix they are accepted but dropped.
- **Upsert by `(versionId, input)`**: the same input in the same version replaces the stored ground truth/metadata (returned with the same example id).
- `versionId` must end in `:v<N>` (e.g. `<datasetId>:v2`). Other ids all map to version number 1 and the second one fails with `500 duplicate key value violates unique constraint "eval_dataset_versions_dataset_id_version_number_key"` — after the examples were already saved.
- Example fields returned: `id, datasetId, versionId, input, output, context, goldenOutput, metadata, createdAt`.

### Versions

```
PATCH /evaluation/datasets/:id/current-version   { "versionId": "<datasetId>:v3" }   → dataset   (404 if the version is unknown)
PATCH /evaluation/datasets/:id/source-metadata   { "sourceMetadata": { … } }         → dataset
```

Uploading examples with a `versionId` registers that version and makes the highest-numbered one current.

### From traces — `POST /evaluation/datasets/from-traces` → `201 { dataset, exampleCount }`

```json
{ "projectId": "demo", "name": "prod-failures", "description": "…",
  "examples": [ { "traceId": "<id>", "goldenOutput": "expected answer", "metadata": { "src": "triage" } } ] }
```

Each example needs `traceId` and non-empty `goldenOutput`; `metadata` values must be **strings**. Each row is built from the trace: `input` = the trace input, `context` = its conversation id, `metadata` = `{ traceId, agentVersion, model, ...yours }`. The new dataset has `sourceType: "manual"` and unversioned rows.

- The trace is looked up with **your API key**, so it must be one written by the same key (see the `evals-trace` skill for scoping).
- Not atomic: the dataset is saved *before* the traces are read. An unknown trace id returns `500 {"error":"Trace not found: <id>"}` (not 404) and leaves an **empty orphan dataset** with that name. Validate trace ids first (`GET /traces/:id`) and tell the user about any orphan; only an admin can delete it.

### Quality — `POST /evaluation/datasets/:id/quality`

```json
{ "metrics": { "overall": ["string_similarity"] } }
```

`metrics` is an object with optional arrays `sql, chart, tool, overall, span, trace, session` (an array → `400`). Returns e.g. `{ totalExamples, minExamplesRequired: 6, relevantExamples, relevanceRatio, scorableExamples, scorableRatio, datasourceCoverageRatio, issues: [], ok }`. It looks at the current version.

### Delete (admin only)

`DELETE /evaluation/datasets?projectId=…` with header `x-dashboard-api-key: $ADMIN_API_KEY` deletes datasets in bulk. Normal keys get `401`; there is no per-dataset delete for integrators.

## Conversation (multi-turn) datasets — `/evaluation/conversations/datasets`

```
POST  /evaluation/conversations/datasets                 { projectId, name, description, sourceType, sourceMetadata }  → 201
GET   /evaluation/conversations/datasets?projectId=      → { datasets }
GET   /evaluation/conversations/datasets/:id             → { dataset, examples }
GET   /evaluation/conversations/datasets/:id/versions
PATCH /evaluation/conversations/datasets/:id/current-version
POST  /evaluation/conversations/datasets/:id/examples    → 201 { count, examples }
```

```json
{ "examples": [ {
  "versionId": null,
  "turns": [
    { "input": "hi", "groundTruth": "hello", "metadata": {} },
    { "userMessage": "bye", "goldenResponse": "goodbye" }
  ],
  "metadata": { "caseId": "conv-1" }
} ] }
```

Every turn needs `input` (or `userMessage`) and `groundTruth` (or `goldenResponse`), both non-empty, else `400`. Stored turns are normalized to `{ input, groundTruth, output }`.
