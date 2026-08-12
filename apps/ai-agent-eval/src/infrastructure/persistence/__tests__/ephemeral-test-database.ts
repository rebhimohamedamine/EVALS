import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(__dirname, "..", "schema.sql");
const migrationsDir = join(__dirname, "..", "migrations");

export type EphemeralTestDatabase = {
  databaseUrl: string;
  drop: () => Promise<void>;
};

function randomSuffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// Provisions a throwaway Postgres database (on the same server DATABASE_URL
// already points at — the local dev Postgres) for integration tests that
// need a real, isolated DB. Replaces the old "delete DATABASE_URL, use a
// temp-dir JSON store" isolation pattern now that JSON storage is gone —
// this gives the same "fresh, empty, disposable per test run" guarantee,
// just against Postgres instead of the filesystem.
export async function createEphemeralTestDatabase(): Promise<EphemeralTestDatabase> {
  const baseUrl = process.env["DATABASE_URL"];
  if (!baseUrl) {
    throw new Error(
      "DATABASE_URL must point at a reachable Postgres server to run integration tests " +
        "(used to provision a throwaway per-test database — nothing is written to the DB it names directly).",
    );
  }

  const dbName = `qwery_eval_test_${randomSuffix()}`;
  const adminUrl = new URL(baseUrl);
  adminUrl.pathname = "/postgres";

  const admin = postgres(adminUrl.toString(), { max: 1 });
  try {
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  const testUrl = new URL(baseUrl);
  testUrl.pathname = `/${dbName}`;
  const databaseUrl = testUrl.toString();

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql.unsafe(readFileSync(schemaPath, "utf8"));
    const migrationFiles = readdirSync(migrationsDir)
      .filter((name) => name.toLowerCase().endsWith(".sql"))
      // Plain codepoint sort, NOT localeCompare — locale-aware collation can
      // order punctuation differently (e.g. "_widgets.sql" before ".sql"),
      // which silently reorders migrations relative to filename order.
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const file of migrationFiles) {
      await sql.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
    }
  } finally {
    await sql.end();
  }

  return {
    databaseUrl,
    drop: async () => {
      const admin2 = postgres(adminUrl.toString(), { max: 1 });
      try {
        // WITH (FORCE) disconnects any lingering sessions (e.g. pg-boss's
        // pool) as part of the drop itself. A plain pg_terminate_backend +
        // DROP DATABASE is racy: the terminate signal isn't synchronous, so
        // the backend may not have disconnected yet when DROP runs, causing
        // "database is being accessed by other users".
        await admin2.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      } finally {
        await admin2.end();
      }
    },
  };
}
