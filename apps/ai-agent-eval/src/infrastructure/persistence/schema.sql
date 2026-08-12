-- ─── Traces table ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS traces (
  id                  TEXT        PRIMARY KEY,
  conversation_id     TEXT        NOT NULL,
  project_id          TEXT        NOT NULL,
  agent_version       TEXT        NOT NULL,
  model_name          TEXT        NOT NULL,

  -- payload (stored as JSONB for query flexibility)
  input               JSONB       NOT NULL DEFAULT 'null',
  output              JSONB,

  -- status machine
  status              TEXT        NOT NULL CHECK (status IN ('running','completed','failed')) DEFAULT 'running',
  error               TEXT,

  -- performance
  total_latency_ms    BIGINT      NOT NULL DEFAULT 0,
  total_prompt_tokens    INTEGER  NOT NULL DEFAULT 0,
  total_completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens        INTEGER     NOT NULL DEFAULT 0,

  -- arbitrary extra data
  metadata            JSONB       NOT NULL DEFAULT '{}',

  -- SaaS multi-tenant isolation
  api_key             TEXT        NOT NULL,

  -- traffic origin (application | evaluation | simulation | playground)
  origin              TEXT        NOT NULL DEFAULT 'application',

  -- timestamps
  started_at          TIMESTAMPTZ NOT NULL,
  ended_at            TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_traces_api_key         ON traces (api_key);
CREATE INDEX IF NOT EXISTS idx_traces_project_id      ON traces (project_id);
CREATE INDEX IF NOT EXISTS idx_traces_conversation_id ON traces (conversation_id);
CREATE INDEX IF NOT EXISTS idx_traces_status          ON traces (status);
CREATE INDEX IF NOT EXISTS idx_traces_started_at      ON traces (started_at DESC);

-- ─── Dashboard Projects (user-selected trace scopes) ────────────────────────
CREATE TABLE IF NOT EXISTS eval_projects (
  api_key      TEXT        NOT NULL,
  id           TEXT        NOT NULL,
  name         TEXT        NOT NULL,
  description  TEXT        NOT NULL DEFAULT '',
  bookmarked   BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (api_key, id)
);

ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS bookmarked BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_eval_projects_api_key_updated_at
  ON eval_projects (api_key, updated_at DESC);

-- ─── Steps table ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS trace_steps (
  id              TEXT        PRIMARY KEY,
  trace_id        TEXT        NOT NULL REFERENCES traces(id) ON DELETE CASCADE,
  -- No FK to trace_steps(id): the parent AGENT span is only written once fully
  -- formed (at the end of its call), after its tool/iteration children have
  -- already been posted referencing its id — so the parent row legitimately
  -- doesn't exist yet when a child row referencing it is inserted.
  parent_step_id  TEXT,
  sequence        INTEGER     NOT NULL,

  type            TEXT        NOT NULL CHECK (type IN ('llm_call','tool_call','retrieval','reasoning','custom')),
  name            TEXT        NOT NULL,

  input           JSONB       NOT NULL DEFAULT 'null',
  output          JSONB,
  error           TEXT,

  latency_ms      BIGINT      NOT NULL DEFAULT 0,

  prompt_tokens      INTEGER,
  completion_tokens  INTEGER,
  total_tokens       INTEGER,

  metadata        JSONB       NOT NULL DEFAULT '{}',
  artifacts       JSONB       NOT NULL DEFAULT '[]',

  started_at      TIMESTAMPTZ NOT NULL,
  ended_at        TIMESTAMPTZ NOT NULL,

  UNIQUE (trace_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_steps_trace_id   ON trace_steps (trace_id);
CREATE INDEX IF NOT EXISTS idx_steps_type       ON trace_steps (type);
-- Backfill for databases created before parent_step_id was added — must run
-- before the index below, or the index creation fails on an existing table
-- that doesn't have the column yet.
ALTER TABLE trace_steps ADD COLUMN IF NOT EXISTS parent_step_id TEXT;
CREATE INDEX IF NOT EXISTS idx_steps_parent_step_id ON trace_steps (parent_step_id);

-- ─── Observability metric results ────────────────────────────────────────────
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

-- Backfill artifacts column for databases created before this column was added
ALTER TABLE trace_steps ADD COLUMN IF NOT EXISTS artifacts JSONB NOT NULL DEFAULT '[]';

-- ─── Evaluation: Datasets ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS eval_datasets (
  id           TEXT        PRIMARY KEY,
  project_id   TEXT        NOT NULL DEFAULT 'default',
  name         TEXT        NOT NULL,
  description  TEXT        NOT NULL DEFAULT '',
  source_type  TEXT        NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','synthetic','benchmark')),
  source_metadata JSONB    NOT NULL DEFAULT '{}',
  current_version_id TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);
ALTER TABLE eval_datasets ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE eval_datasets ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE eval_datasets ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}';
ALTER TABLE eval_datasets ADD COLUMN IF NOT EXISTS current_version_id TEXT;
CREATE INDEX IF NOT EXISTS idx_eval_datasets_project_id ON eval_datasets (project_id);
CREATE INDEX IF NOT EXISTS idx_eval_datasets_source_type ON eval_datasets (source_type);

-- ─── Evaluation: Dataset Examples ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS eval_dataset_examples (
  id            TEXT        PRIMARY KEY,
  dataset_id    TEXT        NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
  version_id    TEXT,
  input         TEXT        NOT NULL,
  output        JSONB,
  context       TEXT,
  golden_output TEXT        NOT NULL,
  metadata      JSONB       NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL
);
ALTER TABLE eval_dataset_examples ADD COLUMN IF NOT EXISTS version_id TEXT;
ALTER TABLE eval_dataset_examples ADD COLUMN IF NOT EXISTS output JSONB;

CREATE INDEX IF NOT EXISTS idx_eval_examples_dataset_id ON eval_dataset_examples (dataset_id);
CREATE INDEX IF NOT EXISTS idx_eval_examples_version_id ON eval_dataset_examples (version_id);

-- ─── Evaluation: Runs ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS eval_runs (
  id              TEXT        PRIMARY KEY,
  dataset_id      TEXT        NOT NULL REFERENCES eval_datasets(id),
  agent_version   TEXT        NOT NULL,
  agent_url       TEXT        NOT NULL,
  -- metrics is a JSONB object shaped as EvaluationMetricsConfig:
  --   { sql: string[], chart: string[], tool: string[], overall: string[] }
  metrics         JSONB       NOT NULL DEFAULT '{"sql":[],"chart":[],"tool":[],"overall":[]}',
  status          TEXT        NOT NULL CHECK (status IN ('pending','running','completed','failed')) DEFAULT 'pending',
  error_message   TEXT,
  created_at      TIMESTAMPTZ NOT NULL,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  -- Shell invocation that produced this run's outputs (client-executed
  -- benchmarks like BirdBenchmark), shaped as EvaluationRunSourceCommand.
  -- Null for runs whose agentUrl the backend itself calls.
  source_command  JSONB
);
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS source_command JSONB;

CREATE INDEX IF NOT EXISTS idx_eval_runs_dataset_id ON eval_runs (dataset_id);
CREATE INDEX IF NOT EXISTS idx_eval_runs_status     ON eval_runs (status);

-- ─── Evaluation: Results ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS eval_results (
  id           TEXT        PRIMARY KEY,
  run_id       TEXT        NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  example_id   TEXT        NOT NULL REFERENCES eval_dataset_examples(id),
  agent_output TEXT        NOT NULL,
  metrics      JSONB       NOT NULL DEFAULT '[]',
  metadata     JSONB       NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, example_id)
);
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}';
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Mirrors metadata.durationMs in a plain column — see
-- migrations/20260713_eval_results_duration_ms.sql for why (metadata is an
-- unbounded JSONB blob too expensive to scan project-wide).
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS duration_ms INTEGER;
-- The UNIQUE(run_id, example_id) constraint above only takes effect for
-- freshly created tables; pre-existing databases get it (after deduping any
-- rows a prior non-upserting saveResult already produced) via
-- migrations/20260707_eval_results_unique_run_example.sql.

CREATE INDEX IF NOT EXISTS idx_eval_results_run_id ON eval_results (run_id);
-- Without this, deleting/cascading eval_dataset_examples (e.g. dropping a
-- dataset) makes Postgres verify the example_id FK with a full sequential
-- scan of eval_results per deleted row — catastrophically slow once either
-- table has more than a few thousand rows.
CREATE INDEX IF NOT EXISTS idx_eval_results_example_id ON eval_results (example_id);

-- ─── Online interactions: raw events ingested from agent hosts ────────────────
CREATE TABLE IF NOT EXISTS interactions (
  id           TEXT        PRIMARY KEY,

  -- multi-tenant and app scoping
  tenant_id    TEXT,
  app          TEXT        NOT NULL,
  env          TEXT        NOT NULL,

  -- agent + model identity
  agent_name   TEXT        NOT NULL,
  agent_version TEXT       NOT NULL,
  model_name   TEXT        NOT NULL,
  model_version TEXT,

  -- task / conversation identifiers
  task_type    TEXT        NOT NULL,
  session_id   TEXT,
  turn_index   INTEGER,

  -- full original event payload as JSONB
  payload      JSONB       NOT NULL,

  -- timestamps
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_interactions_env_created_at
  ON interactions (env, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_interactions_task_type_created_at
  ON interactions (task_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_interactions_agent
  ON interactions (agent_name, agent_version);

CREATE INDEX IF NOT EXISTS idx_interactions_tenant
  ON interactions (tenant_id);

-- ─── Online interactions: evaluation results per interaction ──────────────────
CREATE TABLE IF NOT EXISTS interaction_evals (
  id              TEXT        PRIMARY KEY,
  interaction_id  TEXT        NOT NULL REFERENCES interactions(id) ON DELETE CASCADE,

  metric_name     TEXT        NOT NULL,
  rubric_id       TEXT        NOT NULL,
  rubric_version  TEXT        NOT NULL,
  judge_model     TEXT,

  score           DOUBLE PRECISION NOT NULL,
  label           TEXT,
  reason          TEXT,
  details         JSONB       NOT NULL DEFAULT '{}',

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (interaction_id, metric_name, rubric_id, rubric_version)
);

CREATE INDEX IF NOT EXISTS idx_interaction_evals_interaction
  ON interaction_evals (interaction_id);

CREATE INDEX IF NOT EXISTS idx_interaction_evals_metric
  ON interaction_evals (metric_name);

CREATE INDEX IF NOT EXISTS idx_interaction_evals_created_at
  ON interaction_evals (created_at DESC);

-- ─── Conversation Evaluation: Datasets ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS conversation_datasets (
  id           TEXT        PRIMARY KEY,
  project_id   TEXT        NOT NULL DEFAULT 'default',
  name         TEXT        NOT NULL UNIQUE,
  description  TEXT        NOT NULL DEFAULT '',
  source_type  TEXT        NOT NULL DEFAULT 'manual',
  source_metadata JSONB    NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);
ALTER TABLE conversation_datasets ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE conversation_datasets ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE conversation_datasets ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_conversation_datasets_project_id ON conversation_datasets (project_id);
CREATE INDEX IF NOT EXISTS idx_conversation_datasets_source_type ON conversation_datasets (source_type);

-- ─── Conversation Evaluation: Dataset Examples ───────────────────────────────
CREATE TABLE IF NOT EXISTS conversation_examples (
  id          TEXT        PRIMARY KEY,
  dataset_id  TEXT        NOT NULL REFERENCES conversation_datasets(id) ON DELETE CASCADE,
  -- [{ input: string, groundTruth: string, output: unknown | null, metadata?: object }]
  turns       JSONB       NOT NULL DEFAULT '[]',
  metadata    JSONB       NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversation_examples_dataset_id
  ON conversation_examples (dataset_id);

-- ─── Conversation Evaluation: Runs ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS conversation_eval_runs (
  id                   TEXT        PRIMARY KEY,
  dataset_id           TEXT        NOT NULL REFERENCES conversation_datasets(id),
  agent_version        TEXT        NOT NULL,
  -- per-turn metrics (same shape as eval_runs.metrics)
  per_turn_metrics     JSONB       NOT NULL DEFAULT '{"sql":[],"chart":[],"tool":[],"overall":[]}',
  -- conversation-level metric names
  conversation_metrics JSONB       NOT NULL DEFAULT '[]',
  status               TEXT        NOT NULL CHECK (status IN ('pending','running','completed','failed')) DEFAULT 'pending',
  error_message        TEXT,
  created_at           TIMESTAMPTZ NOT NULL,
  started_at           TIMESTAMPTZ,
  completed_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_conversation_runs_dataset_id
  ON conversation_eval_runs (dataset_id);

CREATE INDEX IF NOT EXISTS idx_conversation_runs_status
  ON conversation_eval_runs (status);

-- ─── Conversation Evaluation: Results ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS conversation_eval_results (
  id                    TEXT        PRIMARY KEY,
  run_id                TEXT        NOT NULL REFERENCES conversation_eval_runs(id) ON DELETE CASCADE,
  example_id            TEXT        NOT NULL REFERENCES conversation_examples(id),
  -- full turn-by-turn transcript and per-turn scores
  turns                 JSONB       NOT NULL DEFAULT '[]',
  -- conversation-level metric scores
  conversation_metrics  JSONB       NOT NULL DEFAULT '[]',
  overall_score         DOUBLE PRECISION NOT NULL DEFAULT 0,
  passed                BOOLEAN     NOT NULL DEFAULT FALSE,
  error                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversation_results_run_id
  ON conversation_eval_results (run_id);

CREATE INDEX IF NOT EXISTS idx_conversation_results_example_id
  ON conversation_eval_results (example_id);

-- ─── Prompt Studio: Prompt Definitions ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS prompts (
  id          TEXT        PRIMARY KEY,         -- stable identifier, e.g. "detect_intent"
  alias       TEXT        NOT NULL,
  description TEXT        NOT NULL DEFAULT '',
  variables   JSONB       NOT NULL DEFAULT '[]',
  created_at  TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL
);

-- ─── Prompt Studio: Version Snapshots (append-only) ──────────────────────────
CREATE TABLE IF NOT EXISTS prompt_versions (
  id           TEXT        PRIMARY KEY,
  prompt_id    TEXT        NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
  version      INTEGER     NOT NULL,
  template     TEXT        NOT NULL,            -- full rendered template text
  hash         TEXT        NOT NULL,            -- SHA-256(template)
  label        TEXT,                            -- e.g. "production", "experiment-v2"
  author       TEXT,
  committed_at TIMESTAMPTZ NOT NULL,
  UNIQUE (prompt_id, version)
);

CREATE INDEX IF NOT EXISTS idx_prompt_versions_prompt_id
  ON prompt_versions (prompt_id);

CREATE INDEX IF NOT EXISTS idx_prompt_versions_label
  ON prompt_versions (prompt_id, label)
  WHERE label IS NOT NULL;

-- ─── Prompt Studio: Eval Run Attribution ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS eval_run_prompts (
  eval_run_id       TEXT        NOT NULL,       -- references eval_runs.id or conversation_eval_runs.id
  prompt_id         TEXT        NOT NULL REFERENCES prompts(id),
  prompt_version_id TEXT        NOT NULL REFERENCES prompt_versions(id),
  PRIMARY KEY (eval_run_id, prompt_id)
);

CREATE INDEX IF NOT EXISTS idx_eval_run_prompts_run_id
  ON eval_run_prompts (eval_run_id);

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

ALTER TABLE adaptive_metric_versions
  ADD COLUMN IF NOT EXISTS configuration JSONB NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_adaptive_metric_versions_metric_status
  ON adaptive_metric_versions (metric_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_adaptive_metric_versions_one_active
  ON adaptive_metric_versions (metric_id)
  WHERE status = 'active';
