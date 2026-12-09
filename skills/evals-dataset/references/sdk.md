# Dataset SDKs (TypeScript and Python)

Env for all clients: `EVAL_API_KEY` (required), `EVAL_PROJECT_ID`, `EVAL_BASE_URL` (default `http://localhost:4097`). Import path for eval helpers: `@evals/tracing-sdk/eval` (the root `@evals/tracing-sdk` re-exports them too).

## TypeScript

### `EvalDataset` — define in code, `push()` to the backend, `pull()` in suites

```ts
import { EvalDataset } from "@evals/tracing-sdk/eval";

export const sqlQuality = new EvalDataset({
  name: "sql-quality-evals",
  description: "Basic SQL generation",
  sourceType: "manual",                       // manual | synthetic | benchmark
  rows: [
    {
      id: "count-orders",                      // stable id → metadata.caseId
      input: "How many orders?",
      groundTruth: "SELECT COUNT(*) FROM orders",
      context: { schema: "orders" },           // optional
      helpers: {},                             // optional
      expectedTools: ["run_sql"],              // optional (string or { name, arguments?, required? })
      metadata: { difficulty: "easy" },
      customMetrics: [{ name: "has_select", fn: (out) => (/SELECT/i.test(out) ? 1 : 0) }], // client-side only
    },
  ],
});

await sqlQuality.push({ projectId: process.env.EVAL_PROJECT_ID }); // find-or-create by name + upload
const goldens = await sqlQuality.pull();                          // server rows merged with local customMetrics by id
```

- `push()` is idempotent: it finds the dataset by name and upserts rows by input (same input → overwritten ground truth, never duplicated).
- `pull()` returns every row of the dataset (all versions/unversioned), with `id` = `metadata.caseId`. `context` comes back as a JSON **string** when it was an object. `customMetrics` are never stored; they are re-attached by `id` from the local definition. Rows added in the UI come back without them. If the dataset is missing on the backend, `pull()` warns and returns the local rows; `pull({ local: true })` skips the network.
- `expectedTools` / `helpers` round-trip through `metadata.__v2_*` (leave those keys alone).
- Use rows in `evalSuite` with `datasetName` (see `evals-evaluator`).

### `EvalClient` — explicit, versioned uploads

```ts
import { EvalClient } from "@evals/tracing-sdk/eval";

const client = new EvalClient(process.env.EVAL_BASE_URL, process.env.EVAL_API_KEY); // (baseUrl?, apiKey?) — key defaults to EVAL_API_KEY

const ds = await client.createDataset({
  name: "checkout-regressions",
  projectId: process.env.EVAL_PROJECT_ID,
  description: "Regression set",
  sourceType: "manual",
  rows: [{ input: "What is 2 + 2?", groundTruth: "4", metadata: { caseId: "case-1" } }],
  versionLabel: "baseline",
});
await client.addRowsToDataset({ datasetId: ds.id, rows: [{ input: "…", groundTruth: "…" }], versionLabel: "prompt-v2" });

const versions = await client.listDatasetVersions(ds.id);                       // [{ id, version, label, rowCount, … }]
const v2 = await client.getDatasetContent({ datasetId: ds.id, versionLabel: "baseline" });
const all = (await client.getDataset(ds.id)).examples;                           // every example, all versions
```

- `createDataset` is find-or-create **by name**, and every call with `rows` adds a **new version** (and makes it current). Don't call it repeatedly with the same rows.
- Versions are numbered from **v2** (an empty dataset reports a synthetic v1). Ids look like `<datasetId>:v<N>`; that shape is required by the backend.
- `getDatasetContent({ datasetId })` with no selector returns **only the latest version's rows**; select with `versionLabel`, `versionId` or `version`.
- Rows need a non-empty `groundTruth` (throws `Missing groundTruth`). The low-level row type has no `context`/`expectedTools`; use `EvalDataset` (or `uploadExamples`) for those.
- Other methods: `findOrCreateDataset(name, description?, projectId?, sourceType?, sourceMetadata?)` → id, `listDatasets(projectId?)`, `getDataset({ id | name, projectId? })`, `uploadExamples(datasetId, examples)` → ids, `findOrCreateConversationDataset`, `uploadConversationExamples`, `listConversationDatasetVersions`, `addConversationRowsToDataset`.
- Errors throw `EvalClientError` with `.statusCode`, `.url`, `.details`.

Convenience functions with the same behavior: `createDataset`, `getDataset`, `getDatasetContent`, `addRowsToDataset`, `listDatasetVersions` (options include `baseUrl`).

### Multi-turn

Use `EvalClient.findOrCreateConversationDataset` / `addConversationRowsToDataset({ datasetId, rows: [{ turns: [{ input, groundTruth }], metadata }], versionLabel })`, or the class `ConversationEvalDataset` from `@evals/tracing-sdk/eval` (same `push()`/`pull()` shape as `EvalDataset`). Every turn needs `input` and `groundTruth`. Conversation pushes are **not** idempotent: every push adds a new version (`:v2`, `:v3`, ...) containing the same rows again, so push once per intended change.

## Python

```python
from evals.eval import EvalDataset, ConversationEvalDataset, create_dataset, list_dataset_versions

ds = EvalDataset(
    name="sql-quality-evals",
    rows=[{"id": "count-orders", "input": "How many orders?", "groundTruth": "SELECT COUNT(*) FROM orders",
           "expectedTools": ["run_sql"], "metadata": {"difficulty": "easy"}}],
)
ds.push()          # project from EVAL_PROJECT_ID (or push(project_id=...)), idempotent by name/input
rows = ds.pull()   # dicts: id, input, groundTruth, context, helpers, expectedTools, metadata, customMetrics?

conv = ConversationEvalDataset(name="support-flows", rows=[{"id": "c1", "turns": [{"input": "hi", "groundTruth": "hello"}]}])
conv.push()        # validates turns at construction (ValueError if input/groundTruth missing)
```

- Same semantics as the TS classes: upsert by input, `caseId` → `id`, `expectedTools`/`helpers` via `metadata.__v2_*`.
- `ConversationEvalDataset.push()` uploads with `versionLabel: "manual"` and is **not idempotent**: each push creates a new version (`:v2`, `:v3`, ...) with the same rows (verified: two pushes of one row → `pull()` returns 2 rows).
- Functions: `create_dataset(rows, name, **options)`, `get_dataset`, `get_dataset_content`, `add_rows_to_dataset`, `list_dataset_versions`, `add_conversation_rows_to_dataset`, `list_conversation_dataset_versions` (take dict params; `base_url` optional).
- `evals.eval.EvalClient` has snake_case equivalents (`find_or_create_dataset`, `upload_examples`, `get_dataset_with_examples`, ...).
- The Python `resolve_eval_api_key` still falls back to legacy env names and `local-dev`; always set `EVAL_API_KEY` explicitly.
