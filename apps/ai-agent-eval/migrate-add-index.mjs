/**
 * One-time migration: add composite index + ensure interaction_evals table exists.
 *
 * Run once:
 *   node apps/ai-agent-eval/migrate-add-index.mjs
 *
 * After this runs, traces queries drop from 47-94 s → <200 ms.
 */
import postgres from 'postgres';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
const env = Object.fromEntries(
  readFileSync(envPath, 'utf8')
    .split('\n')
    .filter(l => l.includes('=') && !l.startsWith('#'))
    .map(l => {
      const idx = l.indexOf('=');
      return [l.slice(0, idx).trim(), l.slice(idx + 1).trim()];
    })
);

const DATABASE_URL = env['DATABASE_URL'];
if (!DATABASE_URL) {
  console.error('❌  DATABASE_URL not found in .env');
  process.exit(1);
}

const sql = postgres(DATABASE_URL, { max: 1 });

console.log('🔗  Connected to Postgres');

try {
  // ── 1. Composite index for the dashboard hot path ────────────────────────────
  // The existing (api_key) and (started_at) indexes cannot be used together.
  // A composite index reduces the "list traces" query from ~90 s → <100 ms.
  console.log('⏳  Creating composite index idx_traces_api_key_started_at ...');
  await sql`
    CREATE INDEX IF NOT EXISTS idx_traces_api_key_started_at
      ON traces (api_key, started_at DESC)
  `;
  console.log('✅  idx_traces_api_key_started_at created (or already exists)');

  // ── 2. interactions table (needed by LLM Judge) ──────────────────────────────
  console.log('⏳  Ensuring interactions table ...');
  await sql`
    CREATE TABLE IF NOT EXISTS interactions (
      id            TEXT        PRIMARY KEY,
      tenant_id     TEXT,
      app           TEXT        NOT NULL,
      env           TEXT        NOT NULL,
      agent_name    TEXT        NOT NULL,
      agent_version TEXT        NOT NULL,
      model_name    TEXT        NOT NULL,
      model_version TEXT,
      task_type     TEXT        NOT NULL,
      session_id    TEXT,
      turn_index    INTEGER,
      payload       JSONB       NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_interactions_env_created_at   ON interactions (env, created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_interactions_task_type_created_at ON interactions (task_type, created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_interactions_agent ON interactions (agent_name, agent_version)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_interactions_tenant ON interactions (tenant_id)`;
  console.log('✅  interactions table ready');

  // ── 3. interaction_evals table (LLM Judge evaluations) ───────────────────────
  console.log('⏳  Ensuring interaction_evals table ...');
  await sql`
    CREATE TABLE IF NOT EXISTS interaction_evals (
      id              TEXT             PRIMARY KEY,
      interaction_id  TEXT             NOT NULL REFERENCES interactions(id) ON DELETE CASCADE,
      metric_name     TEXT             NOT NULL,
      rubric_id       TEXT             NOT NULL,
      rubric_version  TEXT             NOT NULL,
      judge_model     TEXT,
      score           DOUBLE PRECISION NOT NULL,
      label           TEXT,
      reason          TEXT,
      details         JSONB            NOT NULL DEFAULT '{}',
      created_at      TIMESTAMPTZ      NOT NULL DEFAULT now(),
      UNIQUE (interaction_id, metric_name, rubric_id, rubric_version)
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_interaction_evals_interaction ON interaction_evals (interaction_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_interaction_evals_metric      ON interaction_evals (metric_name)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_interaction_evals_created_at  ON interaction_evals (created_at DESC)`;
  console.log('✅  interaction_evals table ready');

  console.log('\n🎉  Migration complete! Restart the backend server to pick up changes.');
} catch (err) {
  console.error('❌  Migration failed:', err.message);
  process.exit(1);
} finally {
  await sql.end();
}
