CREATE TABLE IF NOT EXISTS monitors (
  id UUID PRIMARY KEY,
  project_id TEXT NOT NULL,
  stream_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  rubric_id TEXT,
  metric_pack_id TEXT,
  sample_rate DOUBLE PRECISION NOT NULL DEFAULT 1.0
    CHECK (sample_rate >= 0 AND sample_rate <= 1),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS monitors_project_id_idx ON monitors (project_id);
CREATE INDEX IF NOT EXISTS monitors_project_stream_idx
  ON monitors (project_id, stream_id);
