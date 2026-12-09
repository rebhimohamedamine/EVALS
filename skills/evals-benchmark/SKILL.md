---
name: evals-benchmark
description: Import, inspect, and run text-to-SQL and relational benchmark datasets in evals: BIRD (mini/dev/train), Spider, Spider 2.0 Lite, WikiSQL, RelBench and BEAVER. Use when the user asks to load benchmark datasources, create benchmark eval datasets, run an agent on a benchmark (BirdBenchmark or evalSuite with benchmark metadata), inspect benchmark metadata or on-disk data, or compare benchmark runs.
---

# Evals Benchmark

Benchmark-backed evals: import a public benchmark into a dataset, run an agent over it, and slice results by database/task, split and difficulty. Keep benchmark metadata intact (`benchmarkId`, split, tasks) so runs stay comparable. Scoring configuration is in `evals-evaluator`; dataset mechanics are in `evals-dataset`.

## Benchmarks available (`GET /datasource/benchmark`)

| id | Source | Splits / options | Notes |
|---|---|---|---|
| `bird-mini` | birdsql/bird_mini_dev (500 examples, 11 databases) | `mini_dev_sqlite` (default), `mini_dev_mysql`, `mini_dev_pg` | `bird` is a deprecated alias |
| `bird-dev` | birdsql/bird_sql_dev_20251106 | `dev_20251106` | large |
| `bird-train` | xu3kev/BIRD-SQL-data-train | `train` | very large |
| `wikisql` | salesforce/WikiSQL | `train`, `dev` (default), `test` | |
| `spider` | xlangai/spider | `all` (default), `train`, `dev`, `test` | large archive |
| `spider2-lite` | xlang-ai/Spider2/spider2-lite | `all` | |
| `relbench` | RelBench | splits `train,val,test,all`; datasets `rel-f1` (default), `rel-amazon`, `rel-avito`, ... | needs Python |
| `beaver` | beaverbench/beaver-query | datasets `dw, dw_real, neutron, nova`; setting `0/1/2` | **gated on Hugging Face** |

## Safety: imports are heavy, never start one unasked

Imports download archives, build local databases and write to disk and Postgres. Reference point: `bird-mini` alone is **2.4 GB on disk** here; `bird-dev`, `bird-train` and Spider are larger; BEAVER pulls a ~262 MB gated archive. The machine this was verified on has ~50 GB free (91% used). Before importing anything: run `scripts/inspect_benchmarks.py` (read-only: catalog, what is already on disk, free space, datasets, runs), confirm with the user which benchmark, split, project and `limit`, and note that `limit` limits imported rows but you should assume the assets still download in full. If data is already present, reuse it (re-import is a no-op unless `forceReimport`).

## Workflow

1. **Inspect (read-only):** `python skills/evals-benchmark/scripts/inspect_benchmarks.py`. Read `references/imports.md`.
2. **Import (only if asked):** `POST /datasource/benchmark/<id>` or `pnpm eval:import:<id> [-- --limit N]` (needs `bun`, `EVAL_API_KEY`, `EVAL_PROJECT_ID`). Check the **result**, not just the HTTP status (see below).
3. **Run:** `BirdBenchmark` (BIRD), or `evalSuite` with `benchmarkMeta` (anything else), or the REST run endpoints. Read `references/runs.md`.
4. **Report:** dataset id/name, benchmark id, split, tasks, row count, run id, pass rate, average score, per-database and per-difficulty results, and failure modes. Separate **import problems** (missing data, gated dataset, disk) from **agent quality** problems.

## Behavior you must know (verified unless marked)

- **Only the BIRD routes stream.** `POST /datasource/benchmark/bird-*` answers **HTTP 201 immediately** with `application/x-ndjson`: lines of `{"type":"heartbeat"}`, `{"type":"progress","event":{benchmark,label,current,total,percent}}` and finally `{"type":"result","ok":true,"data":{...}}` or `{"type":"result","ok":false,"error":"..."}`. A **failed BIRD import still has status 201**; read the last line. The other five (`wikisql`, `spider`, `spider2-lite`, `relbench`, `beaver`) return one JSON body (201, with a `progress` array) and fail with `500 {"error": ...}`. The SDK helpers (`loadBenchmark`) handle both.
- **Validation is up front:** a bad option (e.g. `split: "nope"`) is a `400` listing the allowed values.
- **Failures don't leave datasets behind for WikiSQL:** it loads data before creating the dataset (verified with an unreachable `downloadUrl`: `500`, nothing created). Other importers were not tested for this.
- **Re-import is a no-op** for a dataset that already has examples unless `forceReimport: true` (it returns the existing rows).
- **Project default:** the SDK/scripts use `EVAL_PROJECT_ID`, and **fall back to a hard-coded project `qwery-core`** when it is unset; the REST routes with no `projectId` use `default`. Both usually mean `403`. Always pass the project.
- **`GET /evaluation/benchmarks/runs` requires `projectId`** (else `400`) and filters by `benchmarkId` (e.g. `bird-mini`, not `bird`) and `datasetName`.
- **Where data lives:** the backend's `DATA_DIR` (default `apps/ai-agent-eval/data`, not the repo-root `data/`), under `benchmark/<id>/`. Layout for BIRD (verified on disk): `database/<db_id>/<db_id>.sqlite`, `<db_id>.duckdb`, `database_description/`, and `tasks/<db_id>/<db_id>.json`.
- **`BirdBenchmark` reads questions from the Hugging Face datasets-server at run time** (needs internet), independent of the backend import; the import is for backend datasets/UI and local databases.
- **`BirdBenchmark` scoring is text-based:** `sql_normalized_match`, `sql_syntax_valid`, `column_mapping_f1` plus a custom `bird_keyword_coverage`; a case passes at score >= 0.8. It does not execute SQL. Say so when reporting "accuracy".
- **Agent probe (from reading the code, not run):** `evaluate(agent)` calls a plain agent once with a database id string to detect whether it is a factory. Pass a factory `(dbId) => agent`, or accept one stray call.
- BEAVER needs `huggingface-cli login` first; RelBench needs a Python environment (`pythonBin` / `PYTHON_BIN`) and downloads its cache.

## Common requests

- "Import BIRD mini into evals." (confirm size and project first)
- "Run this SQL agent on BIRD / Spider / WikiSQL."
- "Create a small benchmark dataset with a limit."
- "Show benchmark metadata for a run."
- "Compare two benchmark runs." (`GET /evaluation/runs/compare?runIdA=&runIdB=`, see `evals-evaluator`)
- "How much space are the benchmarks using?"
