CREATE TABLE IF NOT EXISTS observability_metric_results (
  project_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('span', 'trace', 'session')),
  entity_id TEXT NOT NULL,
  metrics JSONB NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, level, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_observability_metric_results_project_level
  ON observability_metric_results (project_id, level, updated_at DESC);
