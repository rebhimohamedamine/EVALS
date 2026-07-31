ALTER TABLE dashboard_records
  ADD COLUMN IF NOT EXISTS widgets JSONB NOT NULL DEFAULT '[]'::jsonb;
