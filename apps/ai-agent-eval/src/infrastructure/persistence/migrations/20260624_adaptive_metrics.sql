-- Phase 2: Versioned adaptive LLM-judge metric prompts (CLHF)

CREATE TABLE IF NOT EXISTS adaptive_metrics (
  id              UUID        PRIMARY KEY,
  project_id      TEXT        NOT NULL,
  name            TEXT        NOT NULL,
  level           TEXT        NOT NULL CHECK (level IN ('span', 'trace', 'session')),
  base_rubric_id  TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_adaptive_metrics_project
  ON adaptive_metrics (project_id, name);

CREATE TABLE IF NOT EXISTS adaptive_metric_versions (
  id                  UUID        PRIMARY KEY,
  metric_id           UUID        NOT NULL REFERENCES adaptive_metrics(id) ON DELETE CASCADE,
  version             INTEGER     NOT NULL,
  status              TEXT        NOT NULL CHECK (status IN ('draft', 'active', 'archived')),
  system_prompt       TEXT        NOT NULL,
  criteria_prompt     TEXT        NOT NULL,
  few_shot_examples   JSONB       NOT NULL DEFAULT '[]',
  configuration        JSONB       NOT NULL DEFAULT '{}',
  parent_version_id   UUID        REFERENCES adaptive_metric_versions(id) ON DELETE SET NULL,
  feedback_count      INTEGER     NOT NULL DEFAULT 0,
  created_by          TEXT        NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at        TIMESTAMPTZ,
  UNIQUE (metric_id, version)
);

CREATE INDEX IF NOT EXISTS idx_adaptive_metric_versions_metric_status
  ON adaptive_metric_versions (metric_id, status);

ALTER TABLE adaptive_metric_versions
  ADD COLUMN IF NOT EXISTS configuration JSONB NOT NULL DEFAULT '{}';

CREATE UNIQUE INDEX IF NOT EXISTS idx_adaptive_metric_versions_one_active
  ON adaptive_metric_versions (metric_id)
  WHERE status = 'active';
