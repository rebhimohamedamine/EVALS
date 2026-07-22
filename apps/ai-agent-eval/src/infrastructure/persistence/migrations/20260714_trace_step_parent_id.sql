-- Adds real parent/child span linkage to trace_steps. Previously every step
-- was a flat sibling with no hierarchy — the dashboard synthesized a fake
-- 2-level tree (root -> all steps) because there was nowhere to record which
-- step a tool/iteration span actually belongs to.
--
-- No FK: an AGENT span (the parent) is written once fully formed, at the end
-- of its call, after its tool/iteration children have already been posted
-- referencing its id as parentId — so the parent row legitimately doesn't
-- exist yet when a child row referencing it is inserted.

ALTER TABLE trace_steps ADD COLUMN IF NOT EXISTS parent_step_id TEXT;

CREATE INDEX IF NOT EXISTS idx_steps_parent_step_id ON trace_steps (parent_step_id);
