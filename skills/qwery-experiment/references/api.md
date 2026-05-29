# Repository Experiment API

Routes are mounted under:

```text
/repositories
```

Useful routes:

```http
GET /repositories
GET /repositories/:repositoryId/suites
GET /repositories/:repositoryId/experiments
GET /repositories/:repositoryId/experiments/:experimentId
POST /repositories/:repositoryId/experiments/:experimentId/runs
GET /repositories/experiment-runs
GET /repositories/experiment-runs/:runId
```

Use these routes to inspect existing experiment definitions and run status.

