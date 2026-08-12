-- Monitor eval results were previously written only to a local JSON file
-- (monitor-eval-results.json); this gives them a real Postgres home.

CREATE TABLE IF NOT EXISTS monitor_eval_results (
  id          TEXT        PRIMARY KEY,
  monitor_id  UUID        NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  project_id  TEXT        NOT NULL,
  trace_id    TEXT        NOT NULL,
  run_id      TEXT        NOT NULL,
  score       DOUBLE PRECISION NOT NULL,
  passed      BOOLEAN     NOT NULL,
  metrics     JSONB       NOT NULL DEFAULT '[]',
  created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_monitor_eval_results_monitor_created
  ON monitor_eval_results (monitor_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_monitor_eval_results_monitor_trace
  ON monitor_eval_results (monitor_id, trace_id);
