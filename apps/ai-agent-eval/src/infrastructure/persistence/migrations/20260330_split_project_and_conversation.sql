BEGIN;

-- Legacy traces stored conversation slug/id in traces.project_id.
-- Normalize schema to:
--   traces.conversation_id = conversation slug/id
--   traces.project_id      = real project id

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'traces'
      AND column_name = 'project_id'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'traces'
      AND column_name = 'conversation_id'
  ) THEN
    ALTER TABLE traces RENAME COLUMN project_id TO conversation_id;
  END IF;
END $$;

ALTER TABLE traces ADD COLUMN IF NOT EXISTS conversation_id TEXT;
ALTER TABLE traces ADD COLUMN IF NOT EXISTS project_id TEXT;

-- Backfill conversation_id first.
UPDATE traces
SET conversation_id = COALESCE(NULLIF(conversation_id, ''), id)
WHERE conversation_id IS NULL OR conversation_id = '';

-- 1) Backfill project from metadata.projectId when present.
UPDATE traces
SET project_id = NULLIF(metadata->>'projectId', '')
WHERE (project_id IS NULL OR project_id = '')
  AND NULLIF(metadata->>'projectId', '') IS NOT NULL;

-- 2) Optional stronger mapping if qwery-core conversations table is in the same DB:
-- UPDATE traces t
-- SET project_id = c.project_id::text
-- FROM conversations c
-- WHERE (t.project_id IS NULL OR t.project_id = '')
--   AND c.slug = t.conversation_id;

-- 3) Fallback for unmapped legacy rows.
UPDATE traces
SET project_id = conversation_id
WHERE project_id IS NULL OR project_id = '';

ALTER TABLE traces ALTER COLUMN conversation_id SET NOT NULL;
ALTER TABLE traces ALTER COLUMN project_id SET NOT NULL;

DROP INDEX IF EXISTS idx_traces_project_id;
CREATE INDEX IF NOT EXISTS idx_traces_project_id ON traces (project_id);
CREATE INDEX IF NOT EXISTS idx_traces_conversation_id ON traces (conversation_id);

COMMIT;
