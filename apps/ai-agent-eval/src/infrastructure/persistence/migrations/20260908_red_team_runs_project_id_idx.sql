-- Speed up list(projectId) which filters on payload->>'projectId'.
CREATE INDEX IF NOT EXISTS idx_red_team_runs_project_started_at
  ON red_team_runs (
    (COALESCE(payload->>'projectId', 'default')),
    started_at DESC
  );
