import postgres from "postgres";
import { getLogger } from "../lib/logger";
import { DEFAULT_RETENTION_DAYS } from "../domain/project";
import { getDataDir } from "../infrastructure/persistence/json-file-store";
import { existsSync } from "node:fs";
import { readdir, unlink } from "node:fs/promises";
import { join } from "node:path";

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

async function deleteExpiredJsonTraces(): Promise<number> {
  const retentionDays = Number(
    process.env["DEFAULT_RETENTION_DAYS"] ?? DEFAULT_RETENTION_DAYS,
  );
  const cutoff = Date.now() - retentionDays * 86_400_000;
  const itemsDir = join(getDataDir(), "traces", "items");
  if (!existsSync(itemsDir)) return 0;

  let deleted = 0;
  for (const file of await readdir(itemsDir)) {
    if (!file.endsWith(".json")) continue;
    const path = join(itemsDir, file);
    const raw = await Bun.file(path).text();
    const trace = JSON.parse(raw) as { startedAt?: string };
    const startedAt = trace.startedAt ? Date.parse(trace.startedAt) : NaN;
    if (!Number.isFinite(startedAt) || startedAt >= cutoff) continue;
    await unlink(path);
    deleted += 1;
  }
  return deleted;
}

async function main() {
  const logger = await getLogger();
  const postgresDeleted = await deleteExpiredPostgresTraces();
  const jsonDeleted = await deleteExpiredJsonTraces();
  logger.info(
    { postgresDeleted, jsonDeleted },
    "[retention-worker] Deleted expired traces",
  );
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[retention-worker] Unhandled error");
  process.exitCode = 1;
});
