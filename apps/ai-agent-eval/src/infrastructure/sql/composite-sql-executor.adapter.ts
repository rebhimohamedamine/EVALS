import { existsSync } from "node:fs";
import { importDuckDb } from "../duckdb/sqlite-to-duckdb";
import type {
  MysqlConnectionConfig,
  QueryRows,
  SqlExecution,
  SqlExecutionTarget,
  SqlExecutorPort,
} from "../../domain/ports/sql-executor.port";

function stripTrailingSemicolon(sql: string): string {
  return sql.trim().replace(/;+\s*$/u, "");
}

export async function executeSql(
  databasePath: string,
  sql: string,
): Promise<SqlExecution> {
  if (!existsSync(databasePath)) {
    return { ok: false, error: `database does not exist: ${databasePath}` };
  }

  try {
    const startedAt = performance.now();
    if (/\.(sqlite|db)$/i.test(databasePath)) {
      return {
        ok: true,
        rows: await executeSqlite(databasePath, sql),
        durationMs: Math.max(0, performance.now() - startedAt),
      };
    }
    return {
      ok: true,
      rows: await executeDuckDb(databasePath, sql),
      durationMs: Math.max(0, performance.now() - startedAt),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function executeMysql(
  config: MysqlConnectionConfig,
  sql: string,
): Promise<SqlExecution> {
  const { createConnection } = await import("mysql2/promise");
  let connection: Awaited<ReturnType<typeof createConnection>> | null = null;
  try {
    const startedAt = performance.now();
    connection = await createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
    });
    const [rows] = await connection.query(stripTrailingSemicolon(sql));
    return {
      ok: true,
      rows: rows as QueryRows,
      durationMs: Math.max(0, performance.now() - startedAt),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (connection) await connection.end().catch(() => undefined);
  }
}

async function executeDuckDb(databasePath: string, sql: string): Promise<QueryRows> {
  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(databasePath);
  const connection = await instance.connect();
  try {
    const result = await connection.run(stripTrailingSemicolon(sql));
    return await result.getRowObjectsJS();
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

async function executeSqlite(databasePath: string, sql: string): Promise<QueryRows> {
  const sqlite = await import("bun:sqlite");
  const database = new sqlite.Database(databasePath, { readonly: true });
  try {
    return database.query(stripTrailingSemicolon(sql)).all() as QueryRows;
  } finally {
    database.close();
  }
}

// File extension routes SQLite vs DuckDB (mirrors executeSql); MySQL targets
// carry a full connection config resolved from case metadata upstream.
export class CompositeSqlExecutor implements SqlExecutorPort {
  execute(target: SqlExecutionTarget, sql: string): Promise<SqlExecution> {
    return target.kind === "mysql"
      ? executeMysql(target.config, sql)
      : executeSql(target.path, sql);
  }
}
