BEGIN;

-- ─── Organizations ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_name ON organizations (LOWER(name));

CREATE TABLE IF NOT EXISTS organization_members (
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id     UUID        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role       TEXT        NOT NULL CHECK (role IN ('member', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, org_id)
);
CREATE INDEX IF NOT EXISTS idx_organization_members_org_id ON organization_members (org_id);

-- ─── eval_projects.org_id ───────────────────────────────────────────────────
ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS org_id UUID;

-- Backfill: create "Guepard", make the seeded user its admin, and attach
-- every pre-existing eval_projects row (not just api_key='local-dev' —
-- anything that predates organizations belongs in the bootstrap org) so
-- org_id can safely become NOT NULL below on any environment this
-- migration runs against, not just the one known production DB.
DO $$
DECLARE
  v_org_id UUID;
  v_user_id UUID := '4d2927b5-68db-4877-85e1-cb9a4f4926e5';
BEGIN
  SELECT id INTO v_org_id FROM organizations WHERE LOWER(name) = 'guepard';
  IF v_org_id IS NULL THEN
    v_org_id := gen_random_uuid();
    INSERT INTO organizations (id, name) VALUES (v_org_id, 'Guepard');
  END IF;

  IF EXISTS (SELECT 1 FROM users WHERE id = v_user_id) THEN
    INSERT INTO organization_members (user_id, org_id, role)
    VALUES (v_user_id, v_org_id, 'admin')
    ON CONFLICT (user_id, org_id) DO NOTHING;
  END IF;

  UPDATE eval_projects SET org_id = v_org_id WHERE org_id IS NULL;
END $$;

ALTER TABLE eval_projects ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE eval_projects ADD CONSTRAINT fk_eval_projects_org_id
  FOREIGN KEY (org_id) REFERENCES organizations(id);
CREATE INDEX IF NOT EXISTS idx_eval_projects_org_id ON eval_projects (org_id);

COMMIT;
