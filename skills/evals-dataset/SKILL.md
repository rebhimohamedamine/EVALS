---
name: evals-dataset
description: Create, inspect, version, populate, and derive evals datasets for single-turn, multi-turn (conversation), trace-derived, synthetic, manual, or benchmark evaluation. Use when the user asks to create eval datasets, add or update examples/goldens, manage dataset versions, build datasets from traces, push/pull an EvalDataset, inspect dataset rows, check dataset quality, or prepare data for Evals evaluation runs.
---

# Evals Dataset

Manage evaluation datasets without changing agent runtime behavior. A dataset is a named set of examples (`input` + ground truth) inside a **project**; evaluation runs score an agent's output against it.

## Pick the path

| Situation | Use | Read |
|---|---|---|
| TypeScript code, reusable dataset definitions committed to a repo | `EvalDataset` class: `push()` / `pull()` | `references/sdk.md` |
| Python code | `evals.eval.EvalDataset` / `ConversationEvalDataset` | `references/sdk.md` |
| One-off scripts, versioned uploads | `EvalClient.createDataset` / `addRowsToDataset` | `references/sdk.md` |
| Other languages, curl, CI | REST | `references/api.md` |
| Examples from real traces | `POST /evaluation/datasets/from-traces` | `references/api.md` |
| Multi-turn | conversation datasets (`/evaluation/conversations/datasets`, `ConversationEvalDataset`) | both references |
| Benchmarks (BIRD, Spider, WikiSQL) | `evals-benchmark` skill | |

Env: `EVAL_API_KEY` (required), `EVAL_PROJECT_ID`, `EVAL_BASE_URL` (default `http://localhost:4097`). Never read `.env`; ask the user for the key.

## Workflow

1. **Decide the type and project.** Single-turn or conversation; which project slug. Always pass `projectId`: omitting it targets a `default` project and returns `403`.
2. **Check what exists first.** `GET /evaluation/datasets?projectId=...`. Raw REST create does **not** reject duplicate names: posting the same name again creates a second dataset. SDK `findOrCreateDataset` / `createDataset` / `push()` look up by name for you.
3. **Validate rows before upload.**
   - Single-turn: non-empty `input` and non-empty `groundTruth` (or `goldenOutput`).
   - Conversation: every turn needs non-empty `input` and `groundTruth` (aliases `userMessage`, `goldenResponse` are accepted on REST).
   - Keep slicing metadata (`caseId`, difficulty, task, source trace id). `caseId` is what `pull()` uses as the row id.
4. **Mind the upsert rules** (see below), then upload.
5. **Version deliberately.** New meaning of the dataset = new version (`createDataset(..., versionLabel)` / `addRowsToDataset`). Do not overwrite the user's examples silently.
6. **Verify by reading back.** `GET /evaluation/datasets/:id` (all examples) and `/versions`; report dataset id, project, example count, version id, and source type. Run `scripts/smoke_dataset.py` to check the whole path.

## Behavior you must know

- **Upsert by `(versionId, input)`.** Uploading an example whose input already exists in the same version silently **overwrites its ground truth** (and metadata/output/context). Same input under a different version creates a new row. `push()` twice is therefore safe/idempotent, but it also means a changed answer replaces the old one.
- **Version ids must look like `<datasetId>:v<N>`** (what the SDK generates). Any other id gets version number 1, so a second custom id fails with `500 duplicate key ... eval_dataset_versions_dataset_id_version_number_key` **after the examples were already written**. Don't retry blindly; use the SDK or that id format. Examples uploaded with no `versionId` are unversioned and don't appear in `/versions`.
- **SDK version numbers start at v2.** An empty dataset reports a synthetic v1, so the first `createDataset(rows)` is `v2`. Each call with rows adds a **new** version and makes it current.
- **`getDatasetContent()` without a selector returns only the latest version's rows**, not the whole dataset. Use `getDataset(id).examples` for everything, or pass `versionLabel`/`versionId`/`version`.
- **`expectedTools` and `helpers`** are stored inside `metadata` as JSON strings under `__v2_expectedTools` / `__v2_helpers` (reserved keys; leave them alone). `context` objects come back as a JSON **string**. Backends built before the fix that added this packing silently drop `expectedTools`/`helpers`; verify a push→pull round trip if the user relies on tool metrics.
- **Quality check** is a heuristic (`POST /evaluation/datasets/:id/quality`, needs `metrics` as an object); it evaluates the current version and requires a minimum row count (6). Treat `ok: true` as "not obviously broken", not as "good".
- **Deleting** datasets (`DELETE /evaluation/datasets`) is admin-only (`ADMIN_API_KEY`); ordinary keys cannot clean up test datasets. Name test datasets clearly (`*-smoke-<timestamp>`) and tell the user they remain.
- `from-traces` needs traces the key can read; an unknown trace id returns `500 Trace not found`, not 404.

## Common requests

- "Create a dataset from these examples." / "Add rows to an existing dataset."
- "Build a dataset from these traces."
- "List dataset versions / switch the current version."
- "Push my `.dataset.ts` to evals and pull it in a suite."
- "Prepare a dataset for functional evals."
