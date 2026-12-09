-- Records which user created a project so the dashboard can show its owner.
-- Nullable: projects created before this column existed fall back to the
-- earliest admin of their organization when listed.
ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS created_by_user_id UUID;
