# Benchmark Imports

Default backend:

```text
http://localhost:4097
```

## List Datasources

```http
GET /datasource/benchmark
```

## BIRD

```http
POST /datasource/benchmark/bird
```

Example:

```json
{
  "datasetName": "benchmark-bird-formula-1",
  "task": "formula_1",
  "limit": 20,
  "datasourceRoot": "C:/path/to/MINIDEV"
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

