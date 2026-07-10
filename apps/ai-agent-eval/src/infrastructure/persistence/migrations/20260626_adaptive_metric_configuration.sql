-- Backfill adaptive metric configuration for databases that applied the
-- original adaptive metric migration before the configuration column existed.

ALTER TABLE adaptive_metric_versions
  ADD COLUMN IF NOT EXISTS configuration JSONB NOT NULL DEFAULT '{}';
