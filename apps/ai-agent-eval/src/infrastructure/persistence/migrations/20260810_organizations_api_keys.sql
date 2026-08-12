-- Adds org-scoped API keys: a key can now be scoped to exactly one of
-- project_id (existing) or org_id (new) — never both — or neither
-- (fully unrestricted, site-admin only). Named to sort after
-- 20260810_organizations.sql, whose "organizations" table this FK depends on.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id);
CREATE INDEX IF NOT EXISTS idx_api_keys_org_id ON api_keys (org_id);
ALTER TABLE api_keys ADD CONSTRAINT api_keys_project_xor_org_scope
  CHECK (project_id IS NULL OR org_id IS NULL);
