# Benchmark Imports

Default backend:

```text
http://localhost:4097
```

## List Datasources

```http
GET /datasource/benchmark
```

## BIRD (mini / dev / train)

Three variants share the same import pipeline (HF rows + DB zip + per-task JSON +
auto DuckDB). `bird` is a deprecated alias for `bird-mini`.

```http
POST /datasource/benchmark/bird-mini
POST /datasource/benchmark/bird-dev
POST /datasource/benchmark/bird-train
```

CLI (from evals repo root, backend on :4097, Postgres up):

```bash
pnpm eval:import:bird-mini
pnpm eval:import:bird-dev
pnpm eval:import:bird-train
# or all three:
pnpm eval:import:bird-all
```

On-disk layout after import (Spider-style, one root per variant):

```text
data/benchmark/bird-mini/
  database/<db_id>/<db_id>.sqlite
  database/<db_id>/<db_id>.duckdb
  tasks/<db_id>/<db_id>.json

data/benchmark/bird-dev/
  database/...
  tasks/...

data/benchmark/bird-train/
  database/...
  tasks/...
```

Phased import (recommended for dev/train to avoid OOM):

```bash
pnpm eval:import:bird-dev -- --phase download
pnpm eval:import:bird-dev -- --phase import
pnpm eval:import:bird-dev -- --phase full   # default for mini
```

Migrate an old `bird/datasources/...` install:

```bash
pnpm eval:migrate:bird-layout
```

Example body:

```json
{
  "datasetName": "benchmark-bird-mini-mini_dev_sqlite-all",
  "task": "formula_1",
  "limit": 20
}
```

## WikiSQL

```http
POST /datasource/benchmark/wikisql
```

## Spider

```http
POST /datasource/benchmark/spider
```

## Spider 2.0 Lite

```http
POST /datasource/benchmark/spider2-lite
```

## Benchmark Runs

Create a benchmark run:

```http
POST /evaluation/benchmarks/runs
```

List benchmark runs:

```http
GET /evaluation/benchmarks/runs?benchmarkId=bird&datasetName=<datasetName>
```

Fetch metadata:

```http
GET /evaluation/runs/<runId>/benchmark-meta
```

