import type { DuckDbConnection } from "./duckdb-loader";
import { importDuckDb } from "./duckdb-loader";
import type { SyntheticBenchmarkCase } from "./types";

const SQLITE_CATALOG = "synthetic_sqlite";

type QueryResult = {
  ok: boolean;
  rowCount: number;
  rows: Array<Record<string, unknown>>;
  executionTimeMs: number;
  error?: string;
};

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function isReadOnlySql(sql: string): boolean {
  const normalized = sql.trim().toLowerCase();
  return normalized.startsWith("select") || normalized.startsWith("with");
}

function normalizeSqlForDuckDb(sql: string): string {
  return sql.replace(
    /strftime\(\s*('(?:[^']|'')*')\s*,\s*([A-Za-z_][A-Za-z0-9_."`]*)(\s*\))/giu,
    (_match, format: string, expression: string, close: string) =>
      `strftime(CAST(${expression} AS DATE), ${format}${close}`,
  );
}

function normalizeForJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value))
    return value.map((entry) => normalizeForJson(entry));
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, entry]) => [key, normalizeForJson(entry)],
    );
    return Object.fromEntries(entries);
  }
  return value;
}

async function ensureSqliteExtension(
  connection: DuckDbConnection,
): Promise<void> {
  try {
    await connection.run("LOAD sqlite;");
    return;
  } catch {
    // install fallback below
  }

  try {
    await connection.run("INSTALL sqlite;");
  } catch {
    // already installed
  }
  await connection.run("LOAD sqlite;");
}

async function runSql(sqlitePath: string, sql: string): Promise<QueryResult> {
  if (!isReadOnlySql(sql)) {
    return {
      ok: false,
      rowCount: 0,
      rows: [],
      executionTimeMs: 0,
      error: "Only read-only SELECT/WITH SQL is allowed.",
    };
  }

  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(":memory:");
  const connection = await instance.connect();

  try {
    await ensureSqliteExtension(connection);
    await connection.run(
      `ATTACH ${sqlLiteral(sqlitePath)} AS ${quoteIdentifier(SQLITE_CATALOG)} (TYPE SQLITE);`,
    );

    const tables = (await (
      await connection.run(
        `SELECT table_name AS name
         FROM duckdb_tables()
         WHERE database_name = ${sqlLiteral(SQLITE_CATALOG)}
           AND schema_name = 'main';`,
      )
    ).getRowObjectsJS()) as Array<{ name?: unknown }>;

    for (const table of tables) {
      if (typeof table.name !== "string" || table.name.trim().length === 0)
        continue;
      const tableName = table.name.trim();
      const quoted = quoteIdentifier(tableName);
      await connection.run(`
        CREATE OR REPLACE VIEW ${quoted}
        AS SELECT * FROM ${quoteIdentifier(SQLITE_CATALOG)}.main.${quoted};
      `);
    }

    const startedAt = Date.now();
    const result = await connection.run(normalizeSqlForDuckDb(sql));
    const rows = (await result.getRowObjectsJS()) as Array<
      Record<string, unknown>
    >;
    const executionTimeMs = Date.now() - startedAt;

    return {
      ok: true,
      rowCount: rows.length,
      rows,
      executionTimeMs,
    };
  } catch (error) {
    return {
      ok: false,
      rowCount: 0,
      rows: [],
      executionTimeMs: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export async function validateSyntheticCases(params: {
  sqlitePath: string;
  candidates: SyntheticBenchmarkCase[];
}): Promise<SyntheticBenchmarkCase[]> {
  const validated: SyntheticBenchmarkCase[] = [];

  for (const caseItem of params.candidates) {
    if (caseItem.expectedBehavior === "refuse") {
      validated.push(caseItem);
      continue;
    }

    const execution = await runSql(params.sqlitePath, caseItem.goldenSql);
    if (!execution.ok) {
      console.warn(
        `[synthetic-validate] Skipping ${caseItem.id}: SQL failed (${execution.error ?? "unknown error"})`,
      );
      continue;
    }
    if (execution.rowCount === 0) {
      console.warn(
        `[synthetic-validate] Skipping ${caseItem.id}: SQL returned empty result`,
      );
      continue;
    }

    validated.push({
      ...caseItem,
      validation: {
        rowCount: execution.rowCount,
        preview: execution.rows
          .slice(0, 3)
          .map((row) => normalizeForJson(row) as Record<string, unknown>),
      },
    });
  }

  return validated;
}
