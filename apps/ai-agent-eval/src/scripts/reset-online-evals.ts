import postgres from "postgres";

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error(
      "[reset-online-evals] DATABASE_URL is required to reset interactions.",
    );
    process.exit(1);
  }

  const sql = postgres(databaseUrl);
  try {
    console.warn(
      "[reset-online-evals] WARNING: truncating interactions and interaction_evals (dev-only).",
    );
    await sql`TRUNCATE TABLE interaction_evals, interactions RESTART IDENTITY CASCADE`;
    console.log(
      "[reset-online-evals] Done. All interactions and interaction_evals have been truncated.",
    );
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[reset-online-evals] Failed:", err);
  process.exit(1);
});
