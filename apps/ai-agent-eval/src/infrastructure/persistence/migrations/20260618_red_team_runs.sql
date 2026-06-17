CREATE TABLE IF NOT EXISTS red_team_runs (
  id          TEXT        PRIMARY KEY,
  label       TEXT        NOT NULL,
  status      TEXT        NOT NULL CHECK (status IN ('running', 'completed', 'queued')),
  started_at  TIMESTAMPTZ NOT NULL,
  payload     JSONB       NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_red_team_runs_started_at
  ON red_team_runs (started_at DESC);
