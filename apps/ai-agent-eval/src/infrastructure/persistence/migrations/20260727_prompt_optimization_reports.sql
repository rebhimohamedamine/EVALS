CREATE TABLE IF NOT EXISTS prompt_optimization_reports (
  id             TEXT             PRIMARY KEY,
  project_id     TEXT             NOT NULL DEFAULT 'default',
  label          TEXT             NOT NULL,
  algorithm      TEXT             NOT NULL,
  best_id        TEXT             NOT NULL,
  golden_count   INTEGER          NOT NULL DEFAULT 0,
  baseline_score DOUBLE PRECISION,
  best_score     DOUBLE PRECISION,
  payload        JSONB            NOT NULL,
  created_at     TIMESTAMPTZ      NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prompt_optimization_reports_created_at
  ON prompt_optimization_reports (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_prompt_optimization_reports_project_id
  ON prompt_optimization_reports (project_id);
