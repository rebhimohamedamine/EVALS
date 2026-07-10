-- Migration: replace JSON file stores with Postgres tables.
-- Domains covered:
--   annotations, annotation config, annotation queues
--   alert rules, alert history
--   eval connectors, pipelines, pipeline runs
--   trace inline evals, repository experiment runs
-- red_team_runs already exists in 20260618_red_team_runs.sql (wire app separately).

-- ─── Annotations ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS annotations (
  id           TEXT        PRIMARY KEY,
  trace_id     TEXT        NOT NULL,
  span_id      TEXT,
  type         TEXT        NOT NULL CHECK (type IN ('categorical', 'continuous', 'freeform')),
  key          TEXT        NOT NULL,
  -- string or number, same shape as Annotation.value in the API
  value        JSONB       NOT NULL,
  metadata     JSONB       NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ,
  deleted_at   TIMESTAMPTZ,
  created_by   TEXT        NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_annotations_trace_id
  ON annotations (trace_id);

CREATE INDEX IF NOT EXISTS idx_annotations_trace_key
  ON annotations (trace_id, key)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_annotations_created_at
  ON annotations (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_annotations_created_by
  ON annotations (created_by);

-- Singleton/global config today; project_id allows per-project configs later.
CREATE TABLE IF NOT EXISTS annotation_config (
  project_id        TEXT        PRIMARY KEY DEFAULT 'default',
  version           TEXT,
  annotation_types  JSONB       NOT NULL DEFAULT '{}',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Annotation queues ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS annotation_queues (
  id           UUID        PRIMARY KEY,
  project_id   TEXT        NOT NULL,
  name         TEXT        NOT NULL,
  description  TEXT        NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_annotation_queues_project_updated
  ON annotation_queues (project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS annotation_queue_items (
  queue_id     UUID        NOT NULL REFERENCES annotation_queues(id) ON DELETE CASCADE,
  trace_id     TEXT        NOT NULL,
  span_id      TEXT        NOT NULL DEFAULT '',
  status       TEXT        NOT NULL CHECK (status IN ('pending', 'reviewed')) DEFAULT 'pending',
  assigned_at  TIMESTAMPTZ NOT NULL,
  reviewed_at  TIMESTAMPTZ,
  reviewed_by  TEXT,
  PRIMARY KEY (queue_id, trace_id, span_id)
);

CREATE INDEX IF NOT EXISTS idx_annotation_queue_items_status
  ON annotation_queue_items (queue_id, status, assigned_at DESC);

-- ─── Alerts ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS alert_rules (
  id              TEXT        PRIMARY KEY,
  project_id      TEXT        NOT NULL,
  stream_id       TEXT        NOT NULL DEFAULT 'default',
  name            TEXT        NOT NULL,
  severity        TEXT        NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  window_minutes  INTEGER     NOT NULL CHECK (window_minutes > 0),
  enabled         BOOLEAN     NOT NULL DEFAULT TRUE,
  trigger_type    TEXT,
  webhook_url     TEXT,
  score_threshold DOUBLE PRECISION,
  conditions      JSONB       NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_rules_project_stream
  ON alert_rules (project_id, stream_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS alert_history (
  id              TEXT        PRIMARY KEY,
  rule_id         TEXT        NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  project_id      TEXT        NOT NULL,
  stream_id       TEXT        NOT NULL,
  trigger_type    TEXT        NOT NULL,
  message         TEXT        NOT NULL,
  payload         JSONB       NOT NULL DEFAULT '{}',
  fired_at        TIMESTAMPTZ NOT NULL,
  webhook_status  TEXT        CHECK (webhook_status IN ('sent', 'failed', 'skipped')),
  webhook_error   TEXT
);

CREATE INDEX IF NOT EXISTS idx_alert_history_project_fired
  ON alert_history (project_id, fired_at DESC);

CREATE INDEX IF NOT EXISTS idx_alert_history_rule_fired
  ON alert_history (rule_id, fired_at DESC);

-- ─── No-code pipelines ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS eval_connectors (
  id           TEXT        PRIMARY KEY,
  project_id   TEXT        NOT NULL,
  name         TEXT        NOT NULL,
  type         TEXT        NOT NULL DEFAULT 'http' CHECK (type IN ('http')),
  config       JSONB       NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eval_connectors_project_updated
  ON eval_connectors (project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_eval_connectors_project_name
  ON eval_connectors (project_id, name);

CREATE TABLE IF NOT EXISTS eval_pipelines (
  id           TEXT        PRIMARY KEY,
  project_id   TEXT        NOT NULL,
  name         TEXT        NOT NULL,
  description  TEXT        NOT NULL DEFAULT '',
  nodes        JSONB       NOT NULL DEFAULT '[]',
  edges        JSONB       NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eval_pipelines_project_updated
  ON eval_pipelines (project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_eval_pipelines_project_name
  ON eval_pipelines (project_id, name);

CREATE TABLE IF NOT EXISTS eval_pipeline_runs (
  run_id             TEXT        PRIMARY KEY,
  pipeline_id        TEXT        NOT NULL,
  connector_id       TEXT        NOT NULL,
  dataset_id         TEXT        NOT NULL,
  project_id         TEXT        NOT NULL,
  status             TEXT        CHECK (status IN ('success', 'error')),
  total              INTEGER,
  passed             INTEGER,
  failed             INTEGER,
  avg_score          DOUBLE PRECISION,
  pipeline_snapshot  JSONB,
  node_executions    JSONB       NOT NULL DEFAULT '[]',
  created_at         TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eval_pipeline_runs_pipeline_created
  ON eval_pipeline_runs (pipeline_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_eval_pipeline_runs_project_created
  ON eval_pipeline_runs (project_id, created_at DESC);

-- ─── Per-trace inline evals ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS trace_evals (
  trace_id       TEXT        PRIMARY KEY,
  metrics        JSONB       NOT NULL DEFAULT '[]',
  score          DOUBLE PRECISION NOT NULL,
  passed         BOOLEAN     NOT NULL,
  agent_output   TEXT        NOT NULL,
  golden_output  TEXT        NOT NULL,
  input_preview  TEXT        NOT NULL,
  error          TEXT,
  saved_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trace_evals_saved_at
  ON trace_evals (saved_at DESC);

-- ─── Repository experiments ────────────────────────────────────────────────────
-- Run header + JSONB payloads mirror the current file-tree layout.
-- Large raw outputs go in repository_experiment_artifacts instead of data/experiments/.../raw/

CREATE TABLE IF NOT EXISTS repository_experiment_runs (
  id                TEXT        PRIMARY KEY,
  repository_id     TEXT        NOT NULL,
  experiment_id     TEXT        NOT NULL,
  dataset_id        TEXT        NOT NULL,
  dataset_name      TEXT        NOT NULL,
  status            TEXT        NOT NULL CHECK (
                      status IN ('queued', 'running', 'completed', 'failed', 'cancelled')
                    ),
  primary_metric    JSONB       NOT NULL,
  metrics           JSONB       NOT NULL DEFAULT '[]',
  guardrails        JSONB       NOT NULL DEFAULT '[]',
  guardrail_config  JSONB,
  execution         JSONB       NOT NULL DEFAULT '{}',
  runtime           JSONB,
  adapter           JSONB,
  prepare           JSONB,
  server            JSONB,
  eval              JSONB,
  metric_config     JSONB,
  model             TEXT,
  keep_worktrees    BOOLEAN     NOT NULL DEFAULT FALSE,
  manifest          JSONB,
  comparison        JSONB,
  case_comparisons  JSONB,
  guardrail_results JSONB,
  dataset_snapshot  JSONB,
  created_at        TIMESTAMPTZ NOT NULL,
  started_at        TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  error_message     TEXT
);

CREATE INDEX IF NOT EXISTS idx_repository_experiment_runs_repo_created
  ON repository_experiment_runs (repository_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_repository_experiment_runs_experiment_created
  ON repository_experiment_runs (experiment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS repository_experiment_variants (
  run_id              TEXT        NOT NULL REFERENCES repository_experiment_runs(id) ON DELETE CASCADE,
  variant_id          TEXT        NOT NULL,
  label               TEXT        NOT NULL,
  git_ref             TEXT,
  git_sha             TEXT,
  status              TEXT        NOT NULL CHECK (
                        status IN ('queued', 'running', 'completed', 'failed', 'cancelled')
                      ),
  result              JSONB,
  repetition_results  JSONB,
  logs                JSONB       NOT NULL DEFAULT '[]',
  payload             JSONB,
  started_at          TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  error_message       TEXT,
  PRIMARY KEY (run_id, variant_id)
);

CREATE INDEX IF NOT EXISTS idx_repository_experiment_variants_run_status
  ON repository_experiment_variants (run_id, status);

ALTER TABLE repository_experiment_variants
  ADD COLUMN IF NOT EXISTS payload JSONB;

CREATE TABLE IF NOT EXISTS repository_experiment_artifacts (
  id           TEXT        PRIMARY KEY,
  run_id       TEXT        NOT NULL REFERENCES repository_experiment_runs(id) ON DELETE CASCADE,
  variant_id   TEXT,
  repetition   INTEGER,
  kind         TEXT        NOT NULL,
  file_name    TEXT,
  content      JSONB,
  content_text TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repository_experiment_artifacts_run
  ON repository_experiment_artifacts (run_id, kind);

-- ─── Red team (existing table — add index only) ────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_red_team_runs_status_started
  ON red_team_runs (status, started_at DESC);
