CREATE TABLE IF NOT EXISTS red_team_synthesized_scenarios (
  vulnerability_id  TEXT        PRIMARY KEY,
  payload           JSONB       NOT NULL,
  generated_at      TIMESTAMPTZ NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_red_team_synthesized_scenarios_generated_at
  ON red_team_synthesized_scenarios (generated_at DESC);
