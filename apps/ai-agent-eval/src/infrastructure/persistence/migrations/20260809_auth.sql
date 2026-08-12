-- ─── Auth: Users ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id             UUID        PRIMARY KEY,
  email          TEXT        NOT NULL,
  password_hash  TEXT        NOT NULL,
  is_site_admin  BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));

-- ─── Auth: Sessions ───────────────────────────────────────────────────────────
-- token_hash stores SHA-256(session token) — the raw token only ever exists in
-- the client's cookie, never at rest, so a DB dump can't be replayed as a login.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT        PRIMARY KEY,
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

-- ─── Auth: Project membership (per-project role) ─────────────────────────────
CREATE TABLE IF NOT EXISTS project_members (
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id   TEXT        NOT NULL,
  role         TEXT        NOT NULL CHECK (role IN ('viewer', 'member', 'admin')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_project_id ON project_members (project_id);

-- ─── Auth: API keys ───────────────────────────────────────────────────────────
-- key_hash stores SHA-256(key) — the raw key is shown to the caller exactly
-- once, at creation time, and never persisted or returned again.
-- project_id NULL means the key is not project-restricted (legacy/admin-wide
-- behavior, matching today's PROJECT_API_KEYS-unset default).
CREATE TABLE IF NOT EXISTS api_keys (
  id            UUID        PRIMARY KEY,
  key_hash      TEXT        NOT NULL,
  name          TEXT        NOT NULL,
  project_id    TEXT,
  created_by    UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys (key_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_project_id ON api_keys (project_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_created_by ON api_keys (created_by);
