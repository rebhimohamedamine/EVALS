---
name: qwery-benchmark
description: Import, inspect, configure, and run qwery-eval benchmark datasets such as BIRD, Spider, Spider 2.0 Lite, and WikiSQL. Use when the user asks to load benchmark datasources, create benchmark eval datasets, run SQL benchmark evaluations, inspect benchmark metadata, or compare benchmark runs.
---

# Qwery Benchmark

Use this skill for benchmark-backed eval workflows. Keep benchmark metadata intact so results can be sliced by task, split, datasource, difficulty, and benchmark id.

## Workflow

1. Identify benchmark.
   - Supported: BIRD, Spider, Spider 2.0 Lite, WikiSQL.
   - Confirm local datasource root or remote import path.
   - Read `references/imports.md`.

2. Import dataset.
   - Use the matching `/datasource/benchmark/...` route.
   - Include dataset name, task/split filters, limit, and datasource root when required.
   - Preserve benchmark metadata.

3. Run benchmark evaluation.
   - Use SQL metrics when the expected output is SQL.
   - Include benchmark metadata on runs.
   - Use `qwery-evaluator` for scoring configuration.

4. Report results.
   - Include dataset id/name, benchmark id, split, tasks, row count, run id, pass rate, average score, and major failure modes.
   - Separate benchmark import issues from agent quality issues.

## Common Tasks

- "Import BIRD mini dev into Qwery."
- "Run this SQL agent on Spider."
- "Compare benchmark runs."
- "Create a benchmark dataset with a limit."
- "Show benchmark metadata for a run."

