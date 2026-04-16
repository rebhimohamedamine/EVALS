-- Add project scoping columns for eval datasets (single-turn + conversation)
-- This enables project-filtered summary views in the UI/API.

ALTER TABLE eval_datasets
  ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS idx_eval_datasets_project_id
  ON eval_datasets (project_id);

ALTER TABLE conversation_datasets
  ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS idx_conversation_datasets_project_id
  ON conversation_datasets (project_id);
