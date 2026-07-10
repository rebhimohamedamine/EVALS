-- Pipelines and connectors are keyed by id; duplicate display names per project are allowed in JSON storage.

DROP INDEX IF EXISTS idx_eval_pipelines_project_name;
DROP INDEX IF EXISTS idx_eval_connectors_project_name;

CREATE INDEX IF NOT EXISTS idx_eval_pipelines_project_name
  ON eval_pipelines (project_id, name);

CREATE INDEX IF NOT EXISTS idx_eval_connectors_project_name
  ON eval_connectors (project_id, name);
