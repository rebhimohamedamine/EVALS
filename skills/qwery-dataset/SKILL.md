---
name: qwery-dataset
description: Create, inspect, version, populate, and derive qwery-eval datasets for single-turn, multi-turn, trace-derived, synthetic, manual, or benchmark evaluation. Use when the user asks to create eval datasets, add examples, manage dataset versions, build datasets from traces, inspect dataset rows, or prepare data for Qwery evaluation runs.
---

# Qwery Dataset

Use this skill to manage evaluation datasets without changing agent runtime behavior.

## Workflow

1. Identify dataset type.
   - Single-turn: input, expected output or ground truth, optional metadata.
   - Conversation: multiple turns with per-turn ground truth.
   - Trace-derived: examples selected from existing trace ids.
   - Benchmark: imported from supported benchmark datasources.

2. Choose API or SDK path.
   - For TypeScript code, prefer `EvalClient`, `createDataset`, and `addRowsToDataset`; read `references/sdk.md`.
   - For direct backend operations, use REST routes; read `references/api.md`.

3. Validate rows before upload.
   - Every single-turn row needs non-empty `input` and `groundTruth` or `goldenOutput`.
   - Conversation turns need non-empty `input` and `groundTruth`.
   - Preserve metadata that helps slicing: datasource, difficulty, task, prompt version, route, trace id, or benchmark id.

4. Version intentionally.
   - Add rows as a new version when the dataset meaning changes.
   - Use version labels for human-readable changes, such as `baseline`, `prompt-v2`, or `bird-mini-dev`.
   - Do not silently overwrite user-provided examples.

5. Confirm creation.
   - Fetch the dataset after upload.
   - Report dataset id, row count, version id, and source type.

## Common Tasks

- "Create a dataset from these examples."
- "Add rows to an existing Qwery dataset."
- "Build a dataset from these traces."
- "List dataset versions."
- "Prepare a dataset for functional evals."

