-- Phase 4: Recalculate historical scores after adaptive metric activation (CLHF flywheel)

ALTER TABLE metric_feedback
  ADD COLUMN IF NOT EXISTS trace_id TEXT;

CREATE INDEX IF NOT EXISTS idx_metric_feedback_trace
  ON metric_feedback (trace_id)
  WHERE trace_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS metric_recalculation_runs (
  id                  UUID        PRIMARY KEY,
  project_id          TEXT        NOT NULL,
  metric_id           UUID        NOT NULL,
  metric_name         TEXT        NOT NULL,
  version_id          UUID        NOT NULL,
  previous_version_id UUID,
  scope               TEXT        NOT NULL CHECK (scope IN ('feedback', 'manual')),
  status              TEXT        NOT NULL CHECK (
                        status IN ('pending', 'running', 'completed', 'failed', 'partial')
                      ),
  total_entities      INTEGER     NOT NULL DEFAULT 0,
  completed_entities  INTEGER     NOT NULL DEFAULT 0,
  failed_entities     INTEGER     NOT NULL DEFAULT 0,
  comparisons         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  error               TEXT,
  created_by          TEXT        NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_metric_recalc_project_metric
  ON metric_recalculation_runs (project_id, metric_name, created_at DESC);
