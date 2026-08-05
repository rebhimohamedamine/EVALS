// ─── SQL Executor Port (driven side) ─────────────────────────────────────────
// Metric scoring (execution_accuracy / sql_execution_valid) needs to run
// read-only SQL against a benchmark datasource, but the scoring layer must not
// know whether that's DuckDB, SQLite or MySQL. It resolves a target from case
// metadata and delegates execution to an adapter behind this port.

export type QueryRows = Array<Record<string, unknown>>;

export type SqlExecution =
  | { ok: true; rows: QueryRows; durationMs?: number }
  | { ok: false; error: string };

export type MysqlConnectionConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

export type SqlExecutionTarget =
  | { kind: "file"; path: string }
  | { kind: "mysql"; config: MysqlConnectionConfig };

export interface SqlExecutorPort {
  execute(target: SqlExecutionTarget, sql: string): Promise<SqlExecution>;
}
