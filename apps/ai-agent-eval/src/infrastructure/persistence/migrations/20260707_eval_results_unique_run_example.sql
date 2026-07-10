-- eval_results previously had no way to distinguish "the result for this
-- example within this run" from "a duplicate submission" — saveResult only
-- ever inserted. Resubmitting a case (e.g. rerunning one failed case instead
-- of the whole benchmark) would silently accumulate extra rows instead of
-- replacing the prior one. Dedupe existing duplicates (keep the newest per
-- run_id+example_id pair), then enforce uniqueness so saveResult can upsert.

ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DELETE FROM eval_results a USING eval_results b
WHERE a.run_id = b.run_id
  AND a.example_id = b.example_id
  AND (a.created_at, a.id) < (b.created_at, b.id);

ALTER TABLE eval_results ADD CONSTRAINT uq_eval_results_run_example UNIQUE (run_id, example_id);
