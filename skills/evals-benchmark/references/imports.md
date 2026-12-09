# Benchmark imports

Base `http://localhost:4097`. Every request needs `Authorization: Bearer $EVAL_API_KEY`. All import bodies accept `projectId` (**pass it**), `datasetName`, `limit`, `appendBenchmarkFile`, `forceReimport` (default false).

```
GET  /datasource/benchmark                → { benchmarks: [ { id, name, dataset, defaultSplit|defaultDataset, splits|datasets, tasks, difficulty, filters[] } ] }
GET  /datasource/benchmark/<id>           → { benchmark: { ..., importPath, method: "POST", assetRequirements? , exampleCount? } }
POST /datasource/benchmark/<id>           → import
```

`filters[]` describe the UI form: each has `id`, `type`, `requestKey` (the body key), `options`, `defaultValue`.

## Per-benchmark request bodies (from the schemas)

| id | Body fields |
|---|---|
| `bird-mini`, `bird-dev`, `bird-train` (and alias `bird` = mini) | `split`, `config`, `task` / `tasks[]` (database ids), `difficulty` (`simple|moderate|challenging` or array), `limit`, `datasourceRoot`, `sqliteRoot`, `phase: "download"|"import"|"full"` (default `full`), `forceReimport`, `appendBenchmarkFile` |
| `wikisql` | `split` (`train|dev|test`), `tableId` / `tableIds[]`, `limit`, `dataDir`, `downloadUrl` |
| `spider` | `split` (`all|train|dev|test`), `databaseId` / `databaseIds[]`, `limit`, `dataDir`, `downloadUrl` |
| `spider2-lite` | `split` (`all`), `databaseId` / `databaseIds[]`, `limit`, `dataDir`, `dataUrl`, `goldSqlBaseUrl` |
| `relbench` | `dataset` (`rel-f1` default, ...), `split`, `task` / `tasks[]`, `limit`, `dataDir`, `cacheDir`, `pythonBin`, `download` (default true) |
| `beaver` | `dataset` / `datasets[]` (`dw, dw_real, neutron, nova`), `setting` / `settings[]` (`0,1,2`), `sampleSize`, `limit`, `dataDir`, `cacheDir`, `pythonBin`, `download`, `includeDatabases` (default true; false = metadata only), `forceDatabases` |

Example: `{ "projectId": "demo", "datasetName": "benchmark-bird-mini-formula1", "split": "mini_dev_sqlite", "tasks": ["formula_1"], "limit": 20 }`.

Default dataset names: `benchmark-<id>-<split>-<tasks|all>` (e.g. `benchmark-bird-mini-mini_dev_sqlite-all`, `benchmark-wikisql-dev-<tables>`). Datasets are created with `sourceType: "benchmark"` and rich `sourceMetadata` (`benchmarkId`, `benchmarkDataset`, `benchmarkSplit`, `benchmarkTasks`, `datasourceRoot`, `rowCount`, ...). Example rows carry `metadata.caseId`, `benchmarkId`, split and per-benchmark fields (for BIRD: db id, difficulty, question, golden SQL).

## Response formats (important)

**BIRD variants: streamed NDJSON, HTTP 201 always.**

```
{"type":"progress","event":{"benchmark":"bird-mini","label":"downloading ...","current":3,"total":8,"percent":37,"timestamp":"..."}}
{"type":"heartbeat","timestamp":"..."}                 (every 60 s during long imports)
{"type":"result","ok":true,"data":{ "imported": 20, "dataset": {...}, "sourceMetadata": {...}, "benchmarkFiles": [...] }}
{"type":"result","ok":false,"error":"..."}             (failure: the status is still 201)
```

Always read the final `result` line. Use `curl -N` or the SDK (`loadBenchmark`), not a client that buffers the whole response and only checks the status.

**Other benchmarks: one JSON body.** Success `201` with `{ benchmarkId, benchmarkTitle, benchmarkDataset, split, dataset, versionId, imported, benchmarkFiles, sourceMetadata, examples, progress: [...], assets: { dataDir, archivePath, downloaded } }`. Failure: `500 {"error":"..."}` (verified for WikiSQL with an unreachable download URL: `{"error":"Unable to connect. Is the computer able to access the url?"}`).

**Idempotency:** if the target dataset already has examples and `forceReimport` is not true, the import reuses them and uploads nothing.

## Scripts (repo root; need `bun`, the backend on :4097 and Postgres)

Set `EVAL_API_KEY` and `EVAL_PROJECT_ID` first (without the project id the scripts fall back to a project named `qwery-core`).

```bash
pnpm eval:import:bird-mini | bird-dev | bird-train | bird-all
pnpm eval:import:wikisql | spider | spider2-lite | beaver          # no relbench script
pnpm eval:import:bird-mini -- --limit 20                            # --limit works for all
pnpm eval:import:bird-dev -- --phase download                       # BIRD only: --phase download|import|full
pnpm eval:import:bird-mini -- --tasks formula_1,financial --force-reimport   # BIRD only
pnpm eval:migrate:bird-layout                                       # move an old bird/datasources install to the current layout
pnpm eval:prepare:<name>-duckdb                                     # convert SQLite databases to DuckDB (bird, bird-mini, bird-dev, bird-train, wikisql, spider, spider2, beaver, benchmarks = all)
```

Phased BIRD import (recommended for dev/train to avoid running out of memory): `--phase download`, then `--phase import`.

## On-disk data

`DATA_DIR` (default `apps/ai-agent-eval/data` relative to the repo) `/benchmark/<id>/`. Verified for BIRD mini (2.4 GB, 11 databases):

```text
benchmark/bird-mini/
  database/<db_id>/<db_id>.sqlite  <db_id>.duckdb  database_description/
  tasks/<db_id>/<db_id>.json      # { name, loadedAt, datasetName, datasetId, versionId, sourceMetadata, examples: [{ input, output, groundTruth, metadata }] }
benchmark/relbench/{datasets,tasks}
```

Root overrides (environment variables read by the backend): `DATA_DIR`; BIRD `BIRD_DATASOURCE_ROOT`, `BIRD_DATASET_ROOT`, `BIRD_DB_ROOT`, `BIRD_SQLITE_ROOT`, `QWERY_EVAL_BIRD_ROOT`; `WIKISQL_DATA_DIR` / `WIKISQL_ROOT`; `SPIDER_DATA_DIR` / `SPIDER_ROOT`; `SPIDER2_LITE_DATA_DIR` / `SPIDER2_DATA_DIR`; `BEAVER_DATA_DIR` / `BEAVER_ROOT`; `RELBENCH_QWERY_DATA_DIR`; Python: `PYTHON_BIN` / `PYTHON`. Request-level `dataDir` / `datasourceRoot` override these per call.

## SDK helpers

```ts
import { loadBenchmark } from "@evals/tracing-sdk/eval";   // loadBenchmark(name, options) dispatches to every benchmark; also exported: loadBeaverBenchmark
const r = await loadBenchmark("bird-mini", { projectId: process.env.EVAL_PROJECT_ID, limit: 20, tasks: ["formula_1"], showProgress: true });
// r.imported, r.dataset.name, r.sourceMetadata.datasourceRoot, r.benchmarkFiles
```

They POST to the endpoints above with `EVAL_API_KEY`, follow the NDJSON stream for BIRD, and throw `Failed to load benchmark (<status>): <body>` on HTTP errors or `ok:false` results. Base URL: `EVAL_BASE_URL` (default `http://localhost:4097`).
