import postgres from "postgres";

const runId = process.argv[2];
const sql = postgres(process.env["DATABASE_URL"]!, { max: 1 });
const schema = process.env["PG_BOSS_SCHEMA"] ?? "pgboss";

try {
  const rows = await sql.unsafe(`
    SELECT id, name, state, created_on, started_on, completed_on, data
    FROM ${schema}.job
    WHERE name = 'llm-judge.metric-run'
    ORDER BY created_on DESC
    LIMIT 10
  `);
  console.log(JSON.stringify(rows, null, 2));
  if (runId) {
    const matched = rows.filter(
      (row) =>
        typeof row.data === "object" &&
        row.data !== null &&
        (row.data as { runId?: string }).runId === runId,
    );
    console.log("\nMatching runId:", runId, matched);
  }
} finally {
  await sql.end();
}
