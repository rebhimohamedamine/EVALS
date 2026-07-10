-- Phase 1: Human feedback on LLM-as-judge metric scores (CLHF foundation)

CREATE TABLE IF NOT EXISTS metric_feedback (
  id                  UUID        PRIMARY KEY,
  project_id          TEXT        NOT NULL,
  metric_name         TEXT        NOT NULL,
  metric_version_id   UUID,
  source_type         TEXT        NOT NULL CHECK (
                        source_type IN ('eval_run', 'monitor', 'trace_eval', 'observability')
                      ),
  source_id           TEXT        NOT NULL,
  entity_level        TEXT        NOT NULL CHECK (
                        entity_level IN ('case', 'span', 'trace', 'session')
                      ),
  entity_id           TEXT        NOT NULL,
  span_id             TEXT,
  automated_score     DOUBLE PRECISION,
  automated_label     TEXT,
  automated_reason    TEXT,
  verdict             TEXT        NOT NULL CHECK (verdict IN ('agree', 'disagree')),
  qualitative_feedback TEXT,
  suggested_score     DOUBLE PRECISION,
  reviewer_id         TEXT        NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metric_feedback_project_metric_created
  ON metric_feedback (project_id, metric_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_metric_feedback_entity
  ON metric_feedback (entity_level, entity_id, metric_name);

CREATE INDEX IF NOT EXISTS idx_metric_feedback_verdict
  ON metric_feedback (project_id, metric_name, verdict);
