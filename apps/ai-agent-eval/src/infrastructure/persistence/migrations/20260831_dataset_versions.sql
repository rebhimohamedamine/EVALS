-- First-class dataset version records + latest pointer for conversation datasets.

CREATE TABLE IF NOT EXISTS eval_dataset_versions (
  id              TEXT        PRIMARY KEY,
  dataset_id      TEXT        NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
  version_number  INTEGER     NOT NULL,
  label           TEXT        NOT NULL DEFAULT '',
  example_count   INTEGER     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dataset_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_eval_dataset_versions_dataset_id
  ON eval_dataset_versions (dataset_id);

ALTER TABLE conversation_datasets
  ADD COLUMN IF NOT EXISTS current_version_id TEXT;

CREATE TABLE IF NOT EXISTS conversation_dataset_versions (
  id              TEXT        PRIMARY KEY,
  dataset_id      TEXT        NOT NULL REFERENCES conversation_datasets(id) ON DELETE CASCADE,
  version_number  INTEGER     NOT NULL,
  label           TEXT        NOT NULL DEFAULT '',
  example_count   INTEGER     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dataset_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_conversation_dataset_versions_dataset_id
  ON conversation_dataset_versions (dataset_id);

ALTER TABLE conversation_examples
  ADD COLUMN IF NOT EXISTS version_id TEXT;

CREATE INDEX IF NOT EXISTS idx_conversation_examples_version_id
  ON conversation_examples (version_id);
