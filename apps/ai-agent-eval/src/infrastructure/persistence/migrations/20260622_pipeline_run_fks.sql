-- Pipeline runs are historical records; connector/pipeline rows may be deleted or use legacy ids.

ALTER TABLE eval_pipeline_runs
  DROP CONSTRAINT IF EXISTS eval_pipeline_runs_pipeline_id_fkey;

ALTER TABLE eval_pipeline_runs
  DROP CONSTRAINT IF EXISTS eval_pipeline_runs_connector_id_fkey;
