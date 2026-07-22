-- eval_results.metadata is a large JSONB blob (avg ~38KB, some rows up to
-- 19MB) that the project-wide GET /test-runs listing deliberately avoids
-- selecting — even a narrow `metadata->>'durationMs'` projection forces
-- Postgres to detoast the whole value per row, turning a ~160ms query into
-- 25-35s. That left the list view's per-run average latency always null,
-- since case latency only ever lived inside metadata.durationMs.
--
-- Give it its own lightweight column instead, populated going forward by
-- saveResult and backfilled here for existing rows, so the listing query
-- can read real latency without touching metadata at all.

ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS duration_ms INTEGER;

UPDATE eval_results
SET duration_ms = ROUND((metadata->>'durationMs')::numeric)::integer
WHERE duration_ms IS NULL
  AND metadata ? 'durationMs'
  AND metadata->>'durationMs' ~ '^-?\d+(\.\d+)?$';
