-- A run whose execution is interrupted externally (e.g. a client-executed
-- benchmark script killed with Ctrl+C) never has updateRunStatus called
-- again, so it shows "running" forever with no way to mark it otherwise.
-- Add a "stopped" status so POST /evaluation/runs/:runId/stop can record
-- that intentionally.

ALTER TABLE eval_runs DROP CONSTRAINT IF EXISTS eval_runs_status_check;

ALTER TABLE eval_runs ADD CONSTRAINT eval_runs_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'running'::text, 'completed'::text, 'failed'::text, 'stopped'::text]));
