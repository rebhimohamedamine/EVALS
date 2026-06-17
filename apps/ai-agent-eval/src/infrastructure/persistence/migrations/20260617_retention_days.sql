-- Per-project trace retention (days). Used by retention.worker.ts.
ALTER TABLE eval_projects
  ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 90;
