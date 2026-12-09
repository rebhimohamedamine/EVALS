-- Diagnostics: settings, scans, and clustered issues

CREATE TABLE IF NOT EXISTS diagnostic_settings (
  project_id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  daily_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS diagnostic_scans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL,
  window_from TIMESTAMPTZ NOT NULL,
  window_to TIMESTAMPTZ NOT NULL,
  traces_scanned INTEGER NOT NULL DEFAULT 0,
  issues_upserted INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_diagnostic_scans_project_created
  ON diagnostic_scans (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS diagnostic_issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  signature_key TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  root_cause TEXT NOT NULL DEFAULT '',
  suggested_fix TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  failure_mode TEXT NOT NULL DEFAULT 'unknown',
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  last_scan_count INTEGER NOT NULL DEFAULT 0,
  affected_sessions INTEGER NOT NULL DEFAULT 0,
  sample_trace_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  first_seen_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, signature_key)
);

CREATE INDEX IF NOT EXISTS idx_diagnostic_issues_project_status
  ON diagnostic_issues (project_id, status, last_seen_at DESC);
