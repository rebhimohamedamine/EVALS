import postgres from "postgres";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withDbRetry } from "./db-retry";

const __dirname = dirname(fileURLToPath(import.meta.url));

type SqlFile = {
  readonly name: string;
  readonly content: string;
};

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  const floored = Math.floor(parsed);
  return floored > 0 ? floored : fallback;
}

function formatError(err: unknown): string {
  if (!(err instanceof Error)) return String(err ?? "Unknown error");
  const e = err as Error & {
    code?: string;
    address?: string;
    port?: number;
    errno?: number | string;
    cause?: unknown;
  };
  const details = [
    e.message || "Unknown error",
    e.code ? `code=${e.code}` : null,
    e.address ? `address=${e.address}` : null,
    typeof e.port === "number" ? `port=${e.port}` : null,
    typeof e.errno === "number" || typeof e.errno === "string"
      ? `errno=${e.errno}`
      : null,
  ].filter(Boolean);

  if (e.cause && e.cause instanceof Error && e.cause.message) {
    details.push(`cause=${e.cause.message}`);
  }

  return details.join(" | ");
}

function loadSqlFiles(dir: string): SqlFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(".sql"))
    // Plain codepoint sort, NOT localeCompare — locale-aware collation can
    // order punctuation differently (e.g. "_widgets.sql" before ".sql"),
    // which silently reorders migrations relative to filename order.
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => ({
      name,
      content: readFileSync(join(dir, name), "utf-8"),
    }));
}

const databaseUrl = (process.env["DATABASE_URL"] ?? "").trim();
if (!databaseUrl) {
  console.error("[tracing] DATABASE_URL is not configured. Migration aborted.");
  process.exit(1);
}

const connectTimeoutSeconds = parsePositiveIntEnv("DB_CONNECT_TIMEOUT_SEC", 8);
const retryOptions = {
  retries: parsePositiveIntEnv("DB_RETRY_ATTEMPTS", 5),
  baseDelayMs: parsePositiveIntEnv("DB_RETRY_BASE_MS", 200),
  maxDelayMs: parsePositiveIntEnv("DB_RETRY_MAX_MS", 3000),
};

const sql = postgres(databaseUrl, {
  max: 1,
  connect_timeout: connectTimeoutSeconds,
});

const schemaPath = join(__dirname, "schema.sql");
const migrationsDir = join(__dirname, "migrations");
const schemaSql = readFileSync(schemaPath, "utf-8");
const migrationSqlFiles = loadSqlFiles(migrationsDir);

async function ensureMigrationTable(): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
}

async function isApplied(name: string): Promise<boolean> {
  const rows = await sql<{ name: string }[]>`
    SELECT name
    FROM schema_migrations
    WHERE name = ${name}
    LIMIT 1
  `;
  return rows.length > 0;
}

async function applyMigrationFile(file: SqlFile): Promise<void> {
  await sql.unsafe(file.content);
  await sql`
    INSERT INTO schema_migrations (name, applied_at)
    VALUES (${file.name}, now())
    ON CONFLICT (name) DO NOTHING
  `;
}

try {
  await withDbRetry(
    "connecting to database",
    async () => {
      await sql`SELECT 1`;
    },
    retryOptions,
  );

  await withDbRetry(
    "ensuring migration bookkeeping table",
    async () => {
      await ensureMigrationTable();
    },
    retryOptions,
  );

  await withDbRetry(
    "applying base schema",
    async () => {
      await sql.unsafe(schemaSql);
    },
    retryOptions,
  );

  let appliedCount = 0;
  let skippedCount = 0;

  for (const file of migrationSqlFiles) {
    const alreadyApplied = await withDbRetry(
      `checking migration ${file.name}`,
      async () => isApplied(file.name),
      retryOptions,
    );

    if (alreadyApplied) {
      skippedCount += 1;
      console.log(`[tracing] Skipping migration ${file.name} (already applied).`);
      continue;
    }

    await withDbRetry(
      `applying migration ${file.name}`,
      async () => {
        await applyMigrationFile(file);
      },
      retryOptions,
    );
    appliedCount += 1;
    console.log(`[tracing] Applied migration ${file.name}.`);
  }

  console.log(
    `[tracing] Migration applied successfully. baseSchema=1, migrationsApplied=${appliedCount}, migrationsSkipped=${skippedCount}`,
  );
} catch (err) {
  console.error(`[tracing] Migration failed: ${formatError(err)}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
