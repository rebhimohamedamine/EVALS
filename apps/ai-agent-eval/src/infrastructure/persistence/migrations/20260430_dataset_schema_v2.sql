-- Add first-class dataset creation/source fields and version-aware single-turn rows.

ALTER TABLE eval_datasets
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE eval_datasets
  ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}';

ALTER TABLE eval_datasets
  ADD COLUMN IF NOT EXISTS current_version_id TEXT;

CREATE INDEX IF NOT EXISTS idx_eval_datasets_source_type
  ON eval_datasets (source_type);

ALTER TABLE eval_dataset_examples
  ADD COLUMN IF NOT EXISTS version_id TEXT;

ALTER TABLE eval_dataset_examples
  ADD COLUMN IF NOT EXISTS output JSONB;

CREATE INDEX IF NOT EXISTS idx_eval_examples_version_id
  ON eval_dataset_examples (version_id);
