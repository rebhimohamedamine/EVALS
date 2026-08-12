import postgres from "postgres";
import { getLogger } from "../lib/logger";
import { DEFAULT_RETENTION_DAYS } from "../domain/project";

async function deleteExpiredPostgresTraces(): Promise<number> {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) return 0;

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`
      ALTER TABLE eval_projects
      ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT ${DEFAULT_RETENTION_DAYS}
    `;

    const deleted = await sql<{ count: string }[]>`
      WITH expired AS (
        SELECT t.id
        FROM traces t
        JOIN eval_projects p
          ON p.api_key = t.api_key
         AND p.id = t.project_id
        WHERE t.started_at < NOW() - (p.retention_days || ' days')::interval
      )
      DELETE FROM traces
      WHERE id IN (SELECT id FROM expired)
      RETURNING id
    `;
    return deleted.length;
  } finally {
    await sql.end();
  }
}

async function main() {
  const logger = await getLogger();
  const postgresDeleted = await deleteExpiredPostgresTraces();
  logger.info(
    { postgresDeleted },
    "[retention-worker] Deleted expired traces",
  );
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[retention-worker] Unhandled error");
  process.exitCode = 1;
});
