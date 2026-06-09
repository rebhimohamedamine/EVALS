CREATE TABLE IF NOT EXISTS llm_judge_integrations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  encrypted_credentials TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_llm_judge_integrations_project
  ON llm_judge_integrations(project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_llm_judge_settings (
  project_id TEXT PRIMARY KEY,
  default_integration_id TEXT REFERENCES llm_judge_integrations(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_metric_evaluation_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  integration_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
